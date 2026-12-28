// The setup program of Azkaria, and (built with UNINSTALL) its uninstaller. For the user alone, no administrator
// rights, nothing but Windows' own libraries, and no network.
//
//   Azkaria-Setup.exe                                     asks, then installs or brings up to date
//   Azkaria-Setup.exe --silent                            the same without a window
//   Azkaria-Setup.exe --update "<folder>" <pid> [--hidden]  waits for that process to end, brings the copy in the
//                                                         folder up to date (installed or portable), starts it again
//   Uninstall.exe [--silent]                              removes what was installed; the user's data only when asked
//
// Every file is first written beside the old ones (.new); then the old ones step aside (.old) and the new ones
// take their names. Whatever goes wrong before the end, the old ones come back; `files.txt` lists what belongs to
// the program, and nothing else in the folder is ever touched.
// AZKARIA_SETUP_TEST=<folder> keeps a test run inside that folder and one registry key of its own.
#define COBJMACROS
#define UNICODE
#include <windows.h>
#include <commctrl.h>
#include <compressapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

#define P 1024
#define EXE L"Azkaria.exe"
#define LIST L"files.txt"
#define LINK L"أذكاريا - Azkaria.lnk"

static struct { wchar_t dir[P], menu[P], desk[P], data[P], key[200]; } at;
static const wchar_t *trouble = L"";
static bool silent, ticked, done_ok;           // ticked: the box in the first window

static bool there(const wchar_t *p) { return GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES; }
static void join(wchar_t *out, const wchar_t *a, const wchar_t *b) { swprintf_s(out, P, L"%ls\\%ls", a, b); }
static bool fail(const wchar_t *why) { trouble = why; return false; }

static void known(const KNOWNFOLDERID *id, wchar_t *out) {
    PWSTR p = NULL;
    out[0] = 0;
    if (SUCCEEDED(SHGetKnownFolderPath(id, 0, NULL, &p))) wcscpy_s(out, P, p);
    CoTaskMemFree(p);
}

static bool places(void) {
    wchar_t base[P];
    DWORD n = GetEnvironmentVariableW(L"AZKARIA_SETUP_TEST", base, P);
    bool test = n > 0 && n < P - 200;
    if (test) {
        join(at.dir, base, L"Programs\\Azkaria"); join(at.menu, base, L"menu"); join(at.desk, base, L"desktop"); join(at.data, base, L"data");
    } else {
        known(&FOLDERID_LocalAppData, base);
        if (!base[0]) return false;
        join(at.dir, base, L"Programs\\Azkaria");
        known(&FOLDERID_Programs, at.menu);
        known(&FOLDERID_Desktop, at.desk);
        known(&FOLDERID_RoamingAppData, base);
        join(at.data, base, L"Azkaria");
    }
    swprintf_s(at.key, 200, L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Azkaria%ls", test ? L".Test" : L"");
    return true;
}

// A name below the folder, and nowhere else.
static bool safe(const wchar_t *p) { return *p && *p != L'\\' && *p != L'/' && !wcschr(p, L':') && !wcsstr(p, L".."); }

static void folder_for(const wchar_t *file) {
    wchar_t d[P];
    wcscpy_s(d, P, file);
    wchar_t *cut = wcsrchr(d, L'\\');
    if (cut) { *cut = 0; SHCreateDirectoryExW(NULL, d, NULL); }
}

// Security programs hold a new file for a moment.
static bool move(const wchar_t *from, const wchar_t *to) {
    folder_for(to);
    for (int i = 0; i < 30; i++) {
        if (MoveFileExW(from, to, MOVEFILE_REPLACE_EXISTING)) return true;
        DWORD e = GetLastError();
        if (e != ERROR_ACCESS_DENIED && e != ERROR_SHARING_VIOLATION) return false;
        Sleep(100);
    }
    return false;
}

// Deletes the folder with what is in it; never follows a link out of it.
static void clear(const wchar_t *dir) {
    wchar_t find[P], child[P];
    join(find, dir, L"*");
    WIN32_FIND_DATAW d;
    HANDLE h = FindFirstFileW(find, &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..")) continue;
        join(child, dir, d.cFileName);
        if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) DeleteFileW(child);
        else if (d.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) RemoveDirectoryW(child);
        else clear(child);
    } while (FindNextFileW(h, &d));
    FindClose(h);
    RemoveDirectoryW(dir);
}

// Calls `each` with every name in files.txt, which is among them and so is closed before the first call.
static bool listed(const wchar_t *dir, bool (*each)(const wchar_t *dir, const wchar_t *name)) {
    static wchar_t names[200000];
    wchar_t path[P];
    join(path, dir, LIST);
    FILE *f = _wfopen(path, L"r, ccs=UTF-8");
    if (!f) return true;
    size_t n = fread(names, sizeof *names, sizeof names / sizeof *names - 1, f);
    fclose(f);
    names[n] = 0;
    wchar_t *rest = NULL;
    for (wchar_t *line = wcstok_s(names, L"\r\n", &rest); line; line = wcstok_s(NULL, L"\r\n", &rest))
        if (wcslen(line) < 260 && safe(line) && !each(dir, line)) return false;
    return true;
}

// Asks a running copy from this folder to end, and waits for it.
static bool ended(const wchar_t *dir, DWORD pid) {
    wchar_t exe[P], image[P];
    join(exe, dir, EXE);
    for (HWND w = NULL; (w = FindWindowExW(NULL, w, L"Azkaria.Tray", NULL));) {
        DWORD id = 0, n = P;
        GetWindowThreadProcessId(w, &id);
        HANDLE p = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id);
        if (!p) continue;
        bool ours = QueryFullProcessImageNameW(p, 0, image, &n) && !_wcsicmp(image, exe), gone = true;
        if (ours) {
            PostMessageW(w, RegisterWindowMessageW(L"Azkaria.Quit"), 0, 0);
            gone = WaitForSingleObject(p, 20000) == WAIT_OBJECT_0;
            w = NULL;
        }
        CloseHandle(p);
        if (!gone) return fail(L"البرنامج ما زال يعمل. أغلقه من أيقونته بجوار الساعة ثم حاول مرة أخرى.");
    }
    if (pid) {
        HANDLE p = OpenProcess(SYNCHRONIZE, FALSE, pid);
        if (p) { WaitForSingleObject(p, 20000); CloseHandle(p); }
    }
    return true;
}

static void start_app(const wchar_t *dir, bool hidden) {
    wchar_t exe[P], line[P + 32];
    join(exe, dir, EXE);
    swprintf_s(line, P + 32, L"\"%ls\"%ls", exe, hidden ? L" --hidden" : L"");
    STARTUPINFOW s = { .cb = sizeof s };
    PROCESS_INFORMATION p;
    if (!CreateProcessW(exe, line, NULL, NULL, FALSE, 0, NULL, dir, &s, &p)) return;
    AllowSetForegroundWindow(p.dwProcessId);
    CloseHandle(p.hThread);
    CloseHandle(p.hProcess);
}

static void set_text(const wchar_t *name, const wchar_t *v) { RegSetKeyValueW(HKEY_CURRENT_USER, at.key, name, REG_SZ, v, (DWORD)((wcslen(v) + 1) * sizeof *v)); }
static void set_number(const wchar_t *name, DWORD v) { RegSetKeyValueW(HKEY_CURRENT_USER, at.key, name, REG_DWORD, &v, sizeof v); }

// ---------------------------------------------------------------------------------------------- windows
static const wchar_t *kTitle;
static TASKDIALOG_BUTTON buttons[2];
static HRESULT CALLBACK heard(HWND h, UINT what, WPARAM w, LPARAM l, LONG_PTR ref);
enum { GO = 100, OPEN = 101, BUSY = 102 };

static TASKDIALOGCONFIG page(const wchar_t *head, const wchar_t *text, int n) {
    TASKDIALOGCONFIG c = { .cbSize = sizeof c, .hInstance = GetModuleHandleW(NULL), .pszWindowTitle = kTitle, .pszMainInstruction = head, .pszContent = text,
        .dwFlags = TDF_RTL_LAYOUT | TDF_ALLOW_DIALOG_CANCELLATION, .pszMainIcon = MAKEINTRESOURCEW(1), .cButtons = (UINT)n, .pButtons = buttons, .pfCallback = heard };
    return c;
}

#ifndef UNINSTALL
// ------------------------------------------------------------------------------------------------ setup
static int say(const wchar_t *text, UINT icon) {
    return silent ? 0 : MessageBoxW(NULL, text, L"أذكاريا", icon | MB_RTLREADING | MB_RIGHT | MB_SETFOREGROUND);
}

typedef struct { wchar_t name[260]; const uint8_t *data; uint32_t size; bool placed; } Item;
static Item *items;
static uint32_t count;
static uint64_t bytes;

// Unpacks what this program carries.
static bool unpack(void) {
    HRSRC r = FindResourceW(NULL, MAKEINTRESOURCEW(1), RT_RCDATA);
    HGLOBAL g = r ? LoadResource(NULL, r) : NULL;
    const void *packed = g ? LockResource(g) : NULL;
    DECOMPRESSOR_HANDLE d;
    SIZE_T need = 0, got = 0;
    if (!packed || !CreateDecompressor(COMPRESS_ALGORITHM_LZMS, NULL, &d)) return false;
    Decompress(d, packed, SizeofResource(NULL, r), NULL, 0, &need);
    uint8_t *all = need > 8 ? (uint8_t *)VirtualAlloc(NULL, need, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE) : NULL;
    if (!all || !Decompress(d, packed, SizeofResource(NULL, r), all, need, &got) || got != need || memcmp(all, "AZK1", 4)) return false;
    CloseDecompressor(d);
    memcpy(&count, all + 4, 4);
    if (count == 0 || count > 10000) return false;
    items = (Item *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, count * sizeof *items);
    if (!items) return false;
    size_t i = 8;
    for (uint32_t k = 0; k < count; k++) {
        uint16_t n;
        if (i + 2 > got) return false;
        memcpy(&n, all + i, 2); i += 2;
        if (n >= 256 || i + n + 4u > got) return false;
        MultiByteToWideChar(CP_UTF8, 0, (const char *)all + i, n, items[k].name, 259); i += n;
        memcpy(&items[k].size, all + i, 4); i += 4;
        if (!safe(items[k].name) || items[k].size > got - i) return false;
        items[k].data = all + i;
        i += items[k].size;
        bytes += items[k].size;
    }
    return i == got;
}

static bool write_file(const wchar_t *path, const void *data, DWORD size) {
    folder_for(path);
    HANDLE f = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (f == INVALID_HANDLE_VALUE) return false;
    DWORD w = 0;
    bool ok = WriteFile(f, data, size, &w, NULL) && w == size && FlushFileBuffers(f);
    return CloseHandle(f) && ok;
}

static bool aside(const wchar_t *dir, const wchar_t *name) {
    wchar_t from[P], to[P], old[P];
    join(from, dir, name);
    join(old, dir, L".old");
    join(to, old, name);
    return !there(from) || move(from, to);
}

// Puts everything below `from` back to its place in `dir`.
static void back(const wchar_t *from, const wchar_t *dir) {
    wchar_t find[P], a[P], b[P];
    join(find, from, L"*");
    WIN32_FIND_DATAW d;
    HANDLE h = FindFirstFileW(find, &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..")) continue;
        join(a, from, d.cFileName);
        join(b, dir, d.cFileName);
        if (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) back(a, b); else move(a, b);
    } while (FindNextFileW(h, &d));
    FindClose(h);
    RemoveDirectoryW(from);
}

static bool put_files(const wchar_t *dir) {
    wchar_t fresh[P], old[P], gone[P], a[P], b[P];
    join(fresh, dir, L".new"); join(old, dir, L".old"); join(gone, dir, L".gone");
    if (there(old)) back(old, dir);           // an earlier change was cut off, by a power cut say
    clear(fresh); clear(gone);
    join(a, dir, L"portable.txt");
    bool portable = there(a);
    SHCreateDirectoryExW(NULL, fresh, NULL);
    join(a, fresh, LIST);
    FILE *f = _wfopen(a, L"w, ccs=UTF-8");
    bool ok = f != NULL;
    for (uint32_t i = 0; ok && i < count; i++) {
        if (portable && !wcscmp(items[i].name, L"Uninstall.exe")) { items[i].size = 0; items[i].data = NULL; continue; }
        join(a, fresh, items[i].name);
        ok = write_file(a, items[i].data, items[i].size) && fwprintf(f, L"%ls\n", items[i].name) > 0;
    }
    if (f && (fwprintf(f, L"%ls\n", LIST) < 0 || fclose(f))) ok = false;
    if (!ok) { clear(fresh); return fail(L"تعذرت كتابة الملفات. تأكد من المساحة الخالية ومن صلاحية الكتابة في المجلد."); }
    // From here to the end the program is not whole.
    ok = listed(dir, aside);
    for (uint32_t i = 0; ok && i < count; i++) if (items[i].data) ok = aside(dir, items[i].name);
    if (ok) ok = aside(dir, LIST);
    for (uint32_t i = 0; ok && i < count; i++) {
        if (!items[i].data) continue;
        join(a, fresh, items[i].name); join(b, dir, items[i].name);
        ok = items[i].placed = move(a, b);
    }
    join(a, fresh, LIST); join(b, dir, LIST);
    if (ok) ok = move(a, b);
    if (!ok) {
        for (uint32_t i = 0; i < count; i++) if (items[i].placed) { join(b, dir, items[i].name); DeleteFileW(b); }
        back(old, dir);
        clear(fresh);
        return fail(L"تعذر استبدال الملفات، فبقيت النسخة السابقة كما كانت.");
    }
    if (there(old) && !move(old, gone)) wcscpy_s(gone, P, old);
    clear(gone); clear(fresh);
    return true;
}

static void shortcut(const wchar_t *folder, const wchar_t *dir) {
    wchar_t exe[P], link[P];
    join(exe, dir, EXE); join(link, folder, LINK);
    SHCreateDirectoryExW(NULL, folder, NULL);
    IShellLinkW *s = NULL;
    IPersistFile *f = NULL;
    if (FAILED(CoCreateInstance(&CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER, &IID_IShellLinkW, (void **)&s))) return;
    IShellLinkW_SetPath(s, exe);
    IShellLinkW_SetWorkingDirectory(s, dir);
    IShellLinkW_SetDescription(s, L"Azkaria: مواقيت الصلاة والقرآن والأذكار");
    if (SUCCEEDED(IShellLinkW_QueryInterface(s, &IID_IPersistFile, (void **)&f))) { IPersistFile_Save(f, link, TRUE); IPersistFile_Release(f); }
    IShellLinkW_Release(s);
}

static void enter(const wchar_t *dir) {
    wchar_t t[P + 32], p[P];
    set_text(L"DisplayName", L"Azkaria - أذكاريا");
    set_text(L"DisplayVersion", VERSION);
    set_text(L"Publisher", L"Akram");
    set_text(L"URLInfoAbout", L"https://github.com/akrmz/azkaria");
    set_text(L"InstallLocation", dir);
    join(p, dir, EXE); set_text(L"DisplayIcon", p);
    join(p, dir, L"Uninstall.exe");
    swprintf_s(t, P + 32, L"\"%ls\"", p); set_text(L"UninstallString", t);
    swprintf_s(t, P + 32, L"\"%ls\" --silent", p); set_text(L"QuietUninstallString", t);
    set_number(L"EstimatedSize", (DWORD)(bytes / 1024)); set_number(L"NoModify", 1); set_number(L"NoRepair", 1);
}

static bool work(void) {
    if (!unpack()) return fail(L"ملف التثبيت غير سليم. نزّله مرة أخرى.");
    if (!ended(at.dir, 0)) return false;
    if (!put_files(at.dir)) return false;
    enter(at.dir);
    shortcut(at.menu, at.dir);
    if (ticked) shortcut(at.desk, at.dir);
    return true;
}

static int update(const wchar_t *dir, DWORD pid, bool hidden) {
    wchar_t p[P], mine[P];
    join(p, dir, EXE);
    if (!there(p)) { say(L"لا توجد نسخة من أذكاريا في هذا المجلد.", MB_ICONERROR); return 1; }
    bool ok = unpack() || fail(L"ملف التحديث غير سليم.");
    ok = ok && ended(dir, pid) && put_files(dir);
    DWORD n = sizeof mine;
    if (ok && RegGetValueW(HKEY_CURRENT_USER, at.key, L"InstallLocation", RRF_RT_REG_SZ, NULL, mine, &n) == ERROR_SUCCESS && !_wcsicmp(mine, dir)) enter(dir);
    if (!ok && !hidden) say(trouble, MB_ICONERROR);
    start_app(dir, hidden);
    return ok ? 0 : 1;
}
#else
// ------------------------------------------------------------------------------------------ uninstaller
static const wchar_t kRun[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";

static bool drop(const wchar_t *dir, const wchar_t *name) {
    wchar_t p[P], self[P], away[P], temp[P];
    join(p, dir, name);
    GetModuleFileNameW(NULL, self, P);
    if (!_wcsicmp(p, self)) {                 // a running program can be renamed but not deleted
        GetTempPathW(P, temp);
        if (GetTempFileNameW(temp, L"azk", 0, away)) MoveFileExW(self, away, MOVEFILE_REPLACE_EXISTING);
    } else for (int i = 0; i < 20 && !DeleteFileW(p) && GetLastError() != ERROR_FILE_NOT_FOUND && GetLastError() != ERROR_PATH_NOT_FOUND; i++) Sleep(100);
    for (wchar_t *cut = wcsrchr(p, L'\\'); cut && wcslen(dir) < (size_t)(cut - p); cut = wcsrchr(p, L'\\')) { *cut = 0; RemoveDirectoryW(p); }
    return true;
}

static bool work(void) {
    wchar_t dir[P], p[P], run[P];
    GetModuleFileNameW(NULL, dir, P);
    *wcsrchr(dir, L'\\') = 0;
    join(p, dir, LIST);
    if (!there(p)) return fail(L"لم يُعثر على قائمة ملفات البرنامج، فلم يُحذف شيء.");
    if (!ended(dir, 0)) return false;
    GetTempPathW(P, p);
    SetCurrentDirectoryW(p);
    DWORD n = sizeof run;
    if (RegGetValueW(HKEY_CURRENT_USER, kRun, L"Azkaria", RRF_RT_REG_SZ, NULL, run, &n) == ERROR_SUCCESS) {
        swprintf_s(p, P, L"\"%ls\\" EXE L"\"", dir);
        if (!_wcsnicmp(run, p, wcslen(p))) RegDeleteKeyValueW(HKEY_CURRENT_USER, kRun, L"Azkaria");
    }
    join(p, at.menu, LINK); DeleteFileW(p);
    join(p, at.desk, LINK); DeleteFileW(p);
    listed(dir, drop);
    join(p, dir, LIST); DeleteFileW(p);
    RemoveDirectoryW(dir);
    RegDeleteTreeW(HKEY_CURRENT_USER, at.key);
    if (ticked && there(at.data)) {
        wchar_t two[P + 1] = {0};             // a list with one name, so it ends with two zeros
        wcscpy_s(two, P, at.data);
        SHFILEOPSTRUCTW o = { .wFunc = FO_DELETE, .pFrom = two, .fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_NOERRORUI };
        SHFileOperationW(&o);
    }
    return true;
}
#endif

static DWORD WINAPI worker(void *h) {
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
    done_ok = work();
    static TASKDIALOGCONFIG c;
    if (!done_ok) {
        buttons[0] = (TASKDIALOG_BUTTON){ IDCANCEL, L"إغلاق" };
        c = page(L"لم يكتمل", trouble, 1);
        c.pszMainIcon = TD_ERROR_ICON;
    } else {
#ifdef UNINSTALL
        buttons[0] = (TASKDIALOG_BUTTON){ IDCANCEL, L"إغلاق" };
        c = page(L"أُزيل البرنامج", ticked ? L"ونُقلت بياناتك إلى سلة المحذوفات." : L"وبقيت بياناتك في مكانها، فإن ثبّته لاحقًا وجدتها.", 1);
#else
        buttons[0] = (TASKDIALOG_BUTTON){ OPEN, L"فتح أذكاريا" };
        buttons[1] = (TASKDIALOG_BUTTON){ IDCANCEL, L"إغلاق" };
        c = page(L"اكتمل التثبيت", L"تجده في قائمة ابدأ باسم أذكاريا، ويُحدَّث بنفسه حين يصدر جديد.", 2);
        c.nDefaultButton = OPEN;
#endif
    }
    SendMessageW((HWND)h, TDM_NAVIGATE_PAGE, 0, (LPARAM)&c);
    CoUninitialize();
    return 0;
}

static HRESULT CALLBACK heard(HWND h, UINT what, WPARAM w, LPARAM l, LONG_PTR ref) {
    (void)l; (void)ref;
    static bool busy;
    if (what == TDN_VERIFICATION_CLICKED) { ticked = w != 0; return S_OK; }
    if (what == TDN_NAVIGATED && busy) {
        busy = false;
        SendMessageW(h, TDM_ENABLE_BUTTON, BUSY, FALSE);
        SendMessageW(h, TDM_SET_PROGRESS_BAR_MARQUEE, TRUE, 0);
        HANDLE t = CreateThread(NULL, 0, worker, h, 0, NULL);
        if (t) CloseHandle(t);
        return S_OK;
    }
    if (what != TDN_BUTTON_CLICKED) return S_OK;
    if (w == BUSY) return S_FALSE;
    if (w != GO) return S_OK;
    busy = true;
    buttons[0] = (TASKDIALOG_BUTTON){ BUSY, L"لحظات…" };
#ifdef UNINSTALL
    TASKDIALOGCONFIG c = page(L"يُزال البرنامج…", L" ", 1);
#else
    TASKDIALOGCONFIG c = page(L"يُثبَّت أذكاريا…", L" ", 1);
#endif
    c.dwFlags = TDF_RTL_LAYOUT | TDF_SHOW_MARQUEE_PROGRESS_BAR;
    SendMessageW(h, TDM_NAVIGATE_PAGE, 0, (LPARAM)&c);
    return S_FALSE;
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR line, int show) {
    (void)inst; (void)prev; (void)line; (void)show;
    int argc = 0;
    wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    for (int i = 1; i < argc; i++) if (!wcscmp(argv[i], L"--silent")) silent = true;
    if (!places()) return 1;
    HANDLE once = CreateMutexW(NULL, FALSE, L"Local\\Azkaria.Setup");
    if (once && WaitForSingleObject(once, silent ? 60000 : 0) == WAIT_TIMEOUT) return 2;
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
#ifndef UNINSTALL
    if (argc >= 4 && !wcscmp(argv[1], L"--update")) {
        bool hidden = argc >= 5 && !wcscmp(argv[4], L"--hidden");
        wchar_t dir[P];
        if (!GetFullPathNameW(argv[2], P - 300, dir, NULL)) return 1;
        return update(dir, wcstoul(argv[3], NULL, 10), hidden);
    }
#endif
#ifndef UNINSTALL
    wchar_t p[P];
    join(p, at.dir, EXE);
    bool again = there(p);
    ticked = !again;                         // a shortcut the user deleted stays deleted
#endif
    if (silent) return work() ? 0 : 1;
    INITCOMMONCONTROLSEX ic = { sizeof ic, ICC_STANDARD_CLASSES };
    InitCommonControlsEx(&ic);
    buttons[1] = (TASKDIALOG_BUTTON){ IDCANCEL, L"إلغاء" };
#ifdef UNINSTALL
    kTitle = L"إزالة أذكاريا";
    buttons[0] = (TASKDIALOG_BUTTON){ GO, L"إزالة" };
    TASKDIALOGCONFIG c = page(L"إزالة أذكاريا من هذا الجهاز؟", L"يُحذف البرنامج واختصاراته، وتبقى إعداداتك وتقدمك ما لم تختر حذفها.", 2);
    c.pszVerificationText = L"احذف بياناتي وتلاواتي أيضًا";
#else
    kTitle = L"تثبيت أذكاريا";
    buttons[0] = (TASKDIALOG_BUTTON){ GO, again ? L"تحديث" : L"تثبيت" };
    TASKDIALOGCONFIG c = page(L"أذكاريا " VERSION, again ? L"البرنامج مثبَّت على هذا الجهاز، وسيُحدَّث إلى هذا الإصدار. تبقى بياناتك كما هي."
        : L"مواقيت الصلاة والأذان، والقرآن الكريم مع التفسير والتلاوات، والأذكار.\n\nيُثبَّت لحسابك وحده ولا يحتاج إلى صلاحيات المدير ولا إلى الإنترنت.", 2);
    if (!again) { c.pszVerificationText = L"اختصار على سطح المكتب"; c.dwFlags |= TDF_VERIFICATION_FLAG_CHECKED; }
    c.pszFooter = L"المطوّر: Akram، برنامج مفتوح المصدر برخصة MIT";
#endif
    c.nDefaultButton = GO;
    int pressed = 0;
    if (FAILED(TaskDialogIndirect(&c, &pressed, NULL, NULL))) return 1;
#ifndef UNINSTALL
    if (pressed == OPEN) start_app(at.dir, false);
#endif
    return done_ok ? 0 : 1;
}
