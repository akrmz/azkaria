// The Windows-specific code of the app, but for the downloads in net.c and the listening helper in ear_host.c: tray icon and menu, presence,
// sound, start with Windows, one instance. Everything runs on the UI thread. Commands are queued
// here and collected by az_poll(); nothing calls back into Blood.
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <commdlg.h>
#include <mmsystem.h>
#include <digitalv.h>
#include <stdint.h>
#include <stdbool.h>
#include <wchar.h>

#define AZ_TRAY (WM_APP + 40u)
#define AZ_NET (WM_APP + 41u)
#define AZ_EAR (WM_APP + 42u)
#define AZ_FADE 7u
#define UI_WAKE (WM_APP + 1u)            // pkg/ui's own wake message
enum { CMD_SHOW = 1, CMD_TICK = 2, CMD_SOUND_ENDED = 3, CMD_END_SESSION = 4, CMD_PILL = 5, CMD_FETCHED = 6, CMD_QUIT = 7, CMD_HEARD = 8, CMD_MENU = 100 };

static const wchar_t kClass[] = L"Azkaria.Tray";
static const wchar_t kRun[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
static const wchar_t kName[] = L"Azkaria";
// The app was called HaqibatAlMuslim up to 1.2.0.
static const wchar_t kOldClass[] = L"HaqibatAlMuslim.Tray";
static const wchar_t kOldName[] = L"HaqibatAlMuslim";

static struct {
    HWND hwnd;
    HANDLE once;
    HICON icon, large;                   // for the tray, and for notifications
    UINT taskbar_created, show, quit;
    bool added, test;
    wchar_t tip[128];
    wchar_t menu[4096];
    uint32_t ring[64];
    uint32_t head, tail;
    bool open;                           // an MCI device is open
    MCIDEVICEID device;
    int volume, level, step;             // 0..1000
} az;

static BOOL CALLBACK wake_one(HWND h, LPARAM p) { (void)p; if (h != az.hwnd) PostMessageW(h, UI_WAKE, 0, 0); return TRUE; }

static void push(uint32_t cmd) {
    if (az.head - az.tail < 64u) az.ring[az.head++ % 64u] = cmd;
    EnumThreadWindows(GetCurrentThreadId(), wake_one, 0);
}

// UTF-8 (pointer, length) to a terminated UTF-16 buffer of `cap` units; cut on a character.
static void wide(const uint8_t *s, size_t n, wchar_t *out, int cap) {
    int len = 0;
    if (n > 0 && n < 60000) {
        len = MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, NULL, 0);
        if (len >= cap) {
            wchar_t *all = (wchar_t *)HeapAlloc(GetProcessHeap(), 0, (size_t)len * sizeof(wchar_t));
            if (!all) { out[0] = 0; return; }
            MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, all, len);
            len = cap - 1;
            if (IS_HIGH_SURROGATE(all[len - 1])) len--;
            memcpy(out, all, (size_t)len * sizeof(wchar_t));
            HeapFree(GetProcessHeap(), 0, all);
        } else {
            MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, out, len);
        }
    }
    out[len] = 0;
}

static NOTIFYICONDATAW tray_data(void) {
    NOTIFYICONDATAW d = {0};
    d.cbSize = sizeof d;
    d.hWnd = az.hwnd;
    d.uID = 1;
    return d;
}

static void tray_put(void) {
    NOTIFYICONDATAW d = tray_data();
    d.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
    d.uCallbackMessage = AZ_TRAY;
    d.hIcon = az.icon;
    wcscpy_s(d.szTip, 128, az.tip);
    if (az.added && Shell_NotifyIconW(NIM_MODIFY, &d)) return;
    az.added = Shell_NotifyIconW(NIM_ADD, &d) != 0;
    d.uVersion = NOTIFYICON_VERSION_4;
    if (az.added) Shell_NotifyIconW(NIM_SETVERSION, &d);
}

// The menu text is lines of "id<TAB>flags<TAB>text": flags c = checked, g = grey, b = bold; "-" is a rule.
static void show_menu(int x, int y) {
    HMENU m = CreatePopupMenu();
    if (!m) return;
    wchar_t *p = az.menu;
    while (*p) {
        wchar_t *end = wcschr(p, L'\n');
        if (end) *end = 0;
        if (p[0] == L'-') {
            AppendMenuW(m, MF_SEPARATOR, 0, NULL);
        } else {
            wchar_t *flags = wcschr(p, L'\t');
            wchar_t *text = flags ? wcschr(flags + 1, L'\t') : NULL;
            UINT id = (UINT)wcstoul(p, NULL, 10);
            if (text && id > 0 && id < 1000) {
                MENUITEMINFOW mi = {0};
                mi.cbSize = sizeof mi;
                mi.fMask = MIIM_ID | MIIM_STRING | MIIM_FTYPE | MIIM_STATE;
                mi.fType = MFT_STRING;             // TPM_LAYOUTRTL mirrors the whole menu
                mi.wID = id;
                for (wchar_t *f = flags + 1; f < text; f++) {
                    if (*f == L'c') mi.fState |= MFS_CHECKED;
                    if (*f == L'g') mi.fState |= MFS_DISABLED;
                    if (*f == L'b') mi.fState |= MFS_DEFAULT;
                }
                mi.dwTypeData = text + 1;
                InsertMenuItemW(m, (UINT)GetMenuItemCount(m), TRUE, &mi);
            }
        }
        if (!end) break;
        *end = L'\n';
        p = end + 1;
    }
    SetForegroundWindow(az.hwnd);        // or the menu would not close on a click elsewhere
    UINT id = (UINT)TrackPopupMenuEx(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON | TPM_LAYOUTRTL, x, y, az.hwnd, NULL);
    PostMessageW(az.hwnd, WM_NULL, 0, 0);
    DestroyMenu(m);
    if (id) push(CMD_MENU + id);
}

static void set_level(int level) {
    az.level = level;
    MCI_DGV_SETAUDIO_PARMSW a = {0};
    a.dwItem = MCI_DGV_SETAUDIO_VOLUME;
    a.dwValue = (DWORD)level;
    if (az.open) mciSendCommandW(az.device, MCI_SETAUDIO, MCI_DGV_SETAUDIO_ITEM | MCI_DGV_SETAUDIO_VALUE, (DWORD_PTR)&a);
}

void az_stop(void) {
    if (az.hwnd) KillTimer(az.hwnd, AZ_FADE);
    if (!az.open) return;
    az.open = false;
    mciSendCommandW(az.device, MCI_STOP, 0, 0);
    mciSendCommandW(az.device, MCI_CLOSE, 0, 0);
}

// Holds the sound where it is, or lets it go on. Played again rather than resumed, so that the end
// is still told. 0 when nothing is open.
uint32_t az_hold(uint32_t on) {
    if (!az.open) return 0;
    if (on) return mciSendCommandW(az.device, MCI_PAUSE, 0, 0) == 0;
    MCI_PLAY_PARMS p = {0};
    p.dwCallback = (DWORD_PTR)az.hwnd;
    return mciSendCommandW(az.device, MCI_PLAY, MCI_NOTIFY, (DWORD_PTR)&p) == 0;
}

// Called by the download worker; the window's own thread does the rest.
void az_net_wake(void) { HWND h = az.hwnd; if (h) PostMessageW(h, AZ_NET, 0, 0); }
void az_net_close(void);
// Called by the thread that reads what the listening helper says.
void az_ear_wake(void) { HWND h = az.hwnd; if (h) PostMessageW(h, AZ_EAR, 0, 0); }
void az_ear_stop(void);

static LRESULT CALLBACK proc(HWND h, UINT msg, WPARAM w, LPARAM l) {
    if (msg == az.show && msg) { push(CMD_SHOW); return 0; }
    if (msg == az.quit && msg) { push(CMD_QUIT); return 0; }
    if (msg == az.taskbar_created && msg) { az.added = false; tray_put(); return 0; }
    switch (msg) {
        case AZ_TRAY:
            switch (LOWORD(l)) {
                case NIN_SELECT: case NIN_KEYSELECT: case WM_LBUTTONDBLCLK: push(CMD_SHOW); break;
                case WM_CONTEXTMENU: show_menu((short)LOWORD(w), (short)HIWORD(w)); break;
                case NIN_BALLOONUSERCLICK: push(CMD_SHOW); break;
            }
            return 0;
        case AZ_NET: push(CMD_FETCHED); return 0;
        case AZ_EAR: push(CMD_HEARD); return 0;
        case WM_TIMER:
            if (w == AZ_FADE) {
                int next = az.level + az.step;
                if (next >= az.volume) { next = az.volume; KillTimer(h, AZ_FADE); }
                set_level(next);
            }
            return 0;
        case MM_MCINOTIFY:
            if (az.open && (MCIDEVICEID)l == az.device && (w == MCI_NOTIFY_SUCCESSFUL || w == MCI_NOTIFY_FAILURE)) {
                az_stop();
                push(CMD_SOUND_ENDED);
            }
            return 0;
        case WM_POWERBROADCAST: if (w == PBT_APMRESUMEAUTOMATIC) push(CMD_TICK); return TRUE;
        case WM_HOTKEY: push(CMD_PILL); return 0;
        case WM_TIMECHANGE: push(CMD_TICK); return 0;
        case WM_QUERYENDSESSION: push(CMD_END_SESSION); return TRUE;
    }
    return DefWindowProcW(h, msg, w, l);
}

// The old app and this one would both call the adhan. With the user's leave the old one saves and
// ends. False when the user would rather keep it running.
static bool replace_old(void) {
    HWND old = FindWindowW(kOldClass, NULL);
    if (!old) return true;
    const wchar_t *ask = L"\u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0642\u062F\u064A\u0645\u0629 \u00AB\u062D\u0642\u064A\u0628\u0629 \u0627\u0644\u0645\u0633\u0644\u0645\u00BB \u062A\u0639\u0645\u0644 \u0627\u0644\u0622\u0646. "
        L"\u0647\u0644 \u062A\u0631\u064A\u062F \u0625\u063A\u0644\u0627\u0642\u0647\u0627 \u0648\u0646\u0642\u0644 \u0628\u064A\u0627\u0646\u0627\u062A\u0643 \u0625\u0644\u0649 \u00AB\u0623\u0630\u0643\u0627\u0631\u064A\u0627\u00BB\u061F";
    if (MessageBoxW(NULL, ask, L"\u0623\u0630\u0643\u0627\u0631\u064A\u0627", MB_OKCANCEL | MB_ICONINFORMATION | MB_RTLREADING | MB_RIGHT | MB_SETFOREGROUND) != IDOK) return false;
    DWORD pid = 0;
    GetWindowThreadProcessId(old, &pid);
    HANDLE p = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pid);
    if (!p) return true;
    SendMessageTimeoutW(old, WM_QUERYENDSESSION, 0, 0, SMTO_ABORTIFHUNG, 2000, NULL);    // it saves
    Sleep(2000);
    TerminateProcess(p, 0);
    WaitForSingleObject(p, 5000);
    CloseHandle(p);
    return true;
}

// 0 failed, 1 started, 2 another instance is running (and was asked to show itself).
uint32_t az_open(void) {
    az.show = RegisterWindowMessageW(L"Azkaria.Show");
    az.quit = RegisterWindowMessageW(L"Azkaria.Quit");
    // A test run has data of its own, so it may run beside the user's copy and never disturbs it.
    bool test = az.test = GetEnvironmentVariableW(L"AZKARIA_DATA", NULL, 0) > 1;
    az.once = CreateMutexW(NULL, FALSE, test ? L"Local\\Azkaria.Test" : L"Local\\Azkaria.Once");
    if (az.once && GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND other = test ? NULL : FindWindowW(kClass, NULL);
        if (other) {
            DWORD pid = 0;
            GetWindowThreadProcessId(other, &pid);
            AllowSetForegroundWindow(pid);
            PostMessageW(other, az.show, 0, 0);
        }
        return 2;
    }
    if (!test && !replace_old()) return 2;
    WNDCLASSW c = {0};
    c.lpfnWndProc = proc;
    c.hInstance = GetModuleHandleW(NULL);
    c.lpszClassName = kClass;
    if (!RegisterClassW(&c)) return 0;
    az.taskbar_created = RegisterWindowMessageW(L"TaskbarCreated");
    // A real, never shown, top-level window: message-only ones do not hear broadcasts.
    az.hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, kClass, L"", WS_POPUP, 0, 0, 0, 0, NULL, NULL, c.hInstance, NULL);
    if (!az.hwnd) return 0;
    wchar_t path[MAX_PATH];
    if (GetModuleFileNameW(NULL, path, MAX_PATH)) ExtractIconExW(path, 0, &az.large, &az.icon, 1);
    if (!az.icon) az.icon = LoadIconW(NULL, IDI_APPLICATION);
    tray_put();
    RegisterHotKey(az.hwnd, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 'Z');   // may be taken; the menu still works
    return 1;
}

void az_close(void) {
    az_ear_stop();
    az_net_close();
    az_stop();
    NOTIFYICONDATAW d = tray_data();
    if (az.added) Shell_NotifyIconW(NIM_DELETE, &d);
    az.added = false;
    if (az.hwnd) { UnregisterHotKey(az.hwnd, 1); DestroyWindow(az.hwnd); }
    az.hwnd = NULL;
    if (az.once) CloseHandle(az.once);
    az.once = NULL;
}

uint32_t az_poll(void) { return az.head == az.tail ? 0u : az.ring[az.tail++ % 64u]; }

void az_tip(const uint8_t *s, size_t n) { wide(s, n, az.tip, 128); if (az.hwnd) tray_put(); }

void az_menu(const uint8_t *s, size_t n) { wide(s, n, az.menu, 4096); }

// A native Windows notification.
void az_notify(const uint8_t *title, size_t tn, const uint8_t *body, size_t bn) {
    NOTIFYICONDATAW d = tray_data();
    d.uFlags = NIF_INFO;
    // Windows refuses the whole notification when "large" is asked for with a small icon.
    d.dwInfoFlags = (az.large ? NIIF_USER | NIIF_LARGE_ICON : NIIF_INFO) | NIIF_NOSOUND | NIIF_RESPECT_QUIET_TIME;
    d.hBalloonIcon = az.large;
    wide(title, tn, d.szInfoTitle, 64);
    wide(body, bn, d.szInfo, 256);
    if (az.added) Shell_NotifyIconW(NIM_MODIFY, &d);
}

uint32_t az_set_autostart(uint32_t on);

// 0 normal, 1 full screen, game or presentation, 2 nobody is there (locked or screen saver).
uint32_t az_presence(void) {
    QUERY_USER_NOTIFICATION_STATE q = QUNS_ACCEPTS_NOTIFICATIONS;
    if (FAILED(SHQueryUserNotificationState(&q))) return 0;
    if (q == QUNS_NOT_PRESENT) return 2;
    return q == QUNS_BUSY || q == QUNS_RUNNING_D3D_FULL_SCREEN || q == QUNS_PRESENTATION_MODE ? 1u : 0u;
}

uint32_t az_autostart(void) {
    // The old name's entry becomes this one's.
    if (!az.test && RegGetValueW(HKEY_CURRENT_USER, kRun, kOldName, RRF_RT_REG_SZ, NULL, NULL, NULL) == ERROR_SUCCESS && az_set_autostart(1))
        RegDeleteKeyValueW(HKEY_CURRENT_USER, kRun, kOldName);
    return RegGetValueW(HKEY_CURRENT_USER, kRun, kName, RRF_RT_REG_SZ, NULL, NULL, NULL) == ERROR_SUCCESS ? 1u : 0u;
}

uint32_t az_set_autostart(uint32_t on) {
    if (!on) {
        LSTATUS r = RegDeleteKeyValueW(HKEY_CURRENT_USER, kRun, kName);
        return r == ERROR_SUCCESS || r == ERROR_FILE_NOT_FOUND ? 1u : 0u;
    }
    wchar_t path[MAX_PATH], line[MAX_PATH + 16];
    DWORD n = GetModuleFileNameW(NULL, path, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) return 0;
    swprintf_s(line, MAX_PATH + 16, L"\"%ls\" --hidden", path);
    return RegSetKeyValueW(HKEY_CURRENT_USER, kRun, kName, REG_SZ, line, (DWORD)((wcslen(line) + 1) * sizeof(wchar_t))) == ERROR_SUCCESS ? 1u : 0u;
}

// Plays a .wav or .mp3 file, ending whatever was playing. `volume` 0..1000. 1 when it started.
uint32_t az_play(const uint8_t *path, size_t n, uint32_t volume, uint32_t fade_ms) {
    az_stop();
    if (!az.hwnd) return 0;
    wchar_t file[1024];
    wide(path, n, file, 1024);
    for (wchar_t *c = file; *c; c++) if (*c == L'/') *c = L'\\';   // MCI wants Windows separators
    MCI_DGV_OPEN_PARMSW o = {0};
    o.lpstrDeviceType = L"mpegvideo";
    o.lpstrElementName = file;
    if (mciSendCommandW(0, MCI_OPEN, MCI_OPEN_TYPE | MCI_OPEN_ELEMENT | MCI_WAIT, (DWORD_PTR)&o)) return 0;
    az.device = o.wDeviceID;
    az.open = true;
    az.volume = volume > 1000u ? 1000 : (int)volume;
    bool fade = fade_ms >= 200u && az.volume > 0;
    set_level(fade ? 0 : az.volume);
    MCI_PLAY_PARMS p = {0};
    p.dwCallback = (DWORD_PTR)az.hwnd;
    if (mciSendCommandW(az.device, MCI_PLAY, MCI_NOTIFY, (DWORD_PTR)&p)) { az_stop(); return 0; }
    if (fade) {
        int steps = (int)(fade_ms / 100u);
        az.step = az.volume / steps + 1;
        SetTimer(az.hwnd, AZ_FADE, 100, NULL);
    }
    return 1;
}

void az_volume(uint32_t volume) {
    az.volume = volume > 1000u ? 1000 : (int)volume;
    if (az.hwnd) KillTimer(az.hwnd, AZ_FADE);
    set_level(az.volume);
}

// Lets the user choose a file: kind 0 a sound, 1 a backup to open, 2 where to save a backup.
// Bytes of UTF-8 written to `out`, 0 when cancelled.
uint32_t az_pick(uint32_t kind, uint8_t *out, size_t cap) {
    wchar_t file[1024] = L"";
    if (kind == 2) wcscpy_s(file, 1024, L"Azkaria-backup.json");
    OPENFILENAMEW f = {0};
    f.lStructSize = sizeof f;
    f.hwndOwner = GetActiveWindow();
    f.lpstrFilter = kind ? L"Azkaria (json)\0*.json\0" : L"\u0645\u0644\u0641\u0627\u062A \u0635\u0648\u062A\u064A\u0629 (mp3, wav)\0*.mp3;*.wav\0";
    f.lpstrFile = file;
    f.nMaxFile = 1024;
    f.lpstrDefExt = kind ? L"json" : NULL;
    f.Flags = OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_HIDEREADONLY | (kind == 2 ? OFN_OVERWRITEPROMPT : OFN_FILEMUSTEXIST);
    if (!(kind == 2 ? GetSaveFileNameW(&f) : GetOpenFileNameW(&f))) return 0;
    int len = WideCharToMultiByte(CP_UTF8, 0, file, (int)wcslen(file), NULL, 0, NULL, NULL);
    if (len <= 0 || (size_t)len > cap) return 0;
    return (uint32_t)WideCharToMultiByte(CP_UTF8, 0, file, (int)wcslen(file), (char *)out, len, NULL, NULL);
}

// The primary screen without the taskbar, in points: x, y, width, height.
void az_work_area(int32_t *out, size_t n) {
    if (n < 4) return;
    RECT r = {0, 0, 1280, 720};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &r, 0);
    int dpi = (int)GetDpiForSystem();
    if (dpi < 96) dpi = 96;
    out[0] = MulDiv(r.left, 96, dpi);
    out[1] = MulDiv(r.top, 96, dpi);
    out[2] = MulDiv(r.right - r.left, 96, dpi);
    out[3] = MulDiv(r.bottom - r.top, 96, dpi);
}

static BOOL CALLBACK front_one(HWND h, LPARAM p) {
    wchar_t t[128];
    if (h == az.hwnd || !GetWindowTextW(h, t, 128) || wcscmp(t, (const wchar_t *)p)) return TRUE;
    if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
    SetForegroundWindow(h);
    return FALSE;
}

// Brings our window with this title in front.
void az_front(const uint8_t *title, size_t n) {
    wchar_t t[128];
    wide(title, n, t, 128);
    EnumThreadWindows(GetCurrentThreadId(), front_one, (LPARAM)t);
}

// 1 when the pointer is on our window with this title.
uint32_t az_over(const uint8_t *title, size_t n) {
    wchar_t want[128], t[128];
    POINT p;
    if (!GetCursorPos(&p)) return 0;
    HWND h = GetAncestor(WindowFromPoint(p), GA_ROOT);
    if (!h || GetWindowThreadProcessId(h, NULL) != GetCurrentThreadId() || !GetWindowTextW(h, t, 128)) return 0;
    wide(title, n, want, 128);
    return wcscmp(t, want) == 0;
}

// Moves our window under the pointer until the button is released; 1 and its new x, y in points.
uint32_t az_drag(int32_t *out, size_t n) {
    POINT p;
    if (n < 2 || !GetCursorPos(&p)) return 0;
    HWND h = GetAncestor(WindowFromPoint(p), GA_ROOT);
    if (!h || GetWindowThreadProcessId(h, NULL) != GetCurrentThreadId()) return 0;
    ReleaseCapture();
    SendMessageW(h, WM_SYSCOMMAND, SC_MOVE | HTCAPTION, 0);
    PostMessageW(h, WM_LBUTTONUP, 0, MAKELPARAM(-1, -1));   // the move loop swallowed the release
    RECT r;
    if (!GetWindowRect(h, &r)) return 0;
    int dpi = (int)GetDpiForWindow(h);
    if (dpi < 96) dpi = 96;
    out[0] = MulDiv(r.left, 96, dpi);
    out[1] = MulDiv(r.top, 96, dpi);
    return 1;
}

// The ICU time-zone database that comes with Windows 10 1903 and later. Needed for Morocco, whose clock
// goes back for Ramadan: the classic data below gets that wrong. Elsewhere the classic data comes first,
// because this one still missed Egypt's return to summer time in 2026. False when it is not there.
static bool icu_offset(const wchar_t *zone, int64_t at, int32_t *out) {
    typedef void *(*Open)(const wchar_t *, int32_t, const char *, int, int *);
    typedef void (*Set)(void *, double, int *);
    typedef int32_t (*Get)(const void *, int, int *);
    typedef int32_t (*Id)(const wchar_t *, int32_t, const char *, wchar_t *, int32_t, int *);
    typedef void (*Close)(void *);
    static bool tried;
    static Open open;
    static Set set;
    static Get get;
    static Id id;
    static Close close;
    static void *cal;
    static wchar_t have[128];
    if (!tried) {
        tried = true;
        HMODULE m = LoadLibraryExW(L"icu.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (m) {
            open = (Open)(void *)GetProcAddress(m, "ucal_open");
            set = (Set)(void *)GetProcAddress(m, "ucal_setMillis");
            get = (Get)(void *)GetProcAddress(m, "ucal_get");
            id = (Id)(void *)GetProcAddress(m, "ucal_getTimeZoneIDForWindowsID");
            close = (Close)(void *)GetProcAddress(m, "ucal_close");
        }
    }
    if (!open || !set || !get || !id || !close) return false;
    int err = 0;                                 // above zero is a failure
    if (wcscmp(have, zone)) {
        wchar_t iana[128];
        if (cal) close(cal);
        cal = NULL;
        wcscpy_s(have, 128, zone);
        int32_t n = id(zone, -1, NULL, iana, 128, &err);
        if (err <= 0 && n > 0 && n < 128) cal = open(iana, n, "en", 1, &err);
        if (err > 0) cal = NULL;
    }
    if (!cal) return false;
    err = 0;
    set(cal, (double)at * 1000.0, &err);
    int32_t ms = get(cal, 15, &err) + get(cal, 16, &err);     // the zone's offset and its summer time
    if (err > 0) return false;
    out[0] = ms / 1000;
    return true;
}

// Seconds from UTC in a Windows time zone (empty name: this computer's) at a moment given in Unix
// seconds. 0 when there is no such zone. The rules are Windows' own, kept current by its updates.
uint32_t az_zone(const uint8_t *name, size_t n, int64_t at, int32_t *out, size_t cap) {
    static struct { wchar_t name[128]; DYNAMIC_TIME_ZONE_INFORMATION z; bool ok; } last;
    wchar_t want[128];
    wide(name, n, want, 128);
    if (cap < 1) return 0;
    if (!wcscmp(want, L"Morocco Standard Time") && icu_offset(want, at, out)) return 1;
    if (!want[0]) {
        last.name[0] = 0;
        last.ok = GetDynamicTimeZoneInformation(&last.z) != TIME_ZONE_ID_INVALID;
    } else if (wcscmp(want, last.name)) {
        wcscpy_s(last.name, 128, want);
        last.ok = false;
        for (DWORD i = 0; !last.ok && EnumDynamicTimeZoneInformation(i, &last.z) == ERROR_SUCCESS; i++) last.ok = !wcscmp(last.z.TimeZoneKeyName, want);
    }
    if (!last.ok) return want[0] && icu_offset(want, at, out) ? 1u : 0u;
    ULARGE_INTEGER u, l;
    FILETIME f;
    SYSTEMTIME utc, local;
    u.QuadPart = (ULONGLONG)((at + 11644473600LL) * 10000000LL);
    f.dwLowDateTime = u.LowPart;
    f.dwHighDateTime = u.HighPart;
    if (!FileTimeToSystemTime(&f, &utc) || !SystemTimeToTzSpecificLocalTimeEx(&last.z, &utc, &local) || !SystemTimeToFileTime(&local, &f)) return 0;
    l.LowPart = f.dwLowDateTime;
    l.HighPart = f.dwHighDateTime;
    out[0] = (int32_t)(((LONGLONG)l.QuadPart - (LONGLONG)u.QuadPart) / 10000000LL);
    return 1;
}

// Puts text on the clipboard.
uint32_t az_copy(const uint8_t *s, size_t n) {
    if (!n || n > 1000000 || !az.hwnd) return 0;
    int len = MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, NULL, 0);
    HGLOBAL g = len > 0 ? GlobalAlloc(GMEM_MOVEABLE, ((size_t)len + 1) * sizeof(wchar_t)) : NULL;
    wchar_t *p = g ? (wchar_t *)GlobalLock(g) : NULL;
    if (!p) { if (g) GlobalFree(g); return 0; }
    MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, p, len);
    p[len] = 0;
    GlobalUnlock(g);
    bool done = false;
    if (OpenClipboard(az.hwnd)) {
        EmptyClipboard();
        done = SetClipboardData(CF_UNICODETEXT, g) != NULL;      // now Windows owns it
        CloseClipboard();
    }
    if (!done) GlobalFree(g);
    return done ? 1u : 0u;
}

static bool copy_all(const wchar_t *from, const wchar_t *to) {
    wchar_t a[1024], b[1024];
    WIN32_FIND_DATAW d;
    if (!CreateDirectoryW(to, NULL) && GetLastError() != ERROR_ALREADY_EXISTS) return false;
    if (swprintf_s(a, 1024, L"%ls\\*", from) < 0) return false;
    HANDLE f = FindFirstFileW(a, &d);
    if (f == INVALID_HANDLE_VALUE) return false;
    bool ok = true;
    do {
        if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..") || (d.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) continue;
        if (swprintf_s(a, 1024, L"%ls\\%ls", from, d.cFileName) < 0 || swprintf_s(b, 1024, L"%ls\\%ls", to, d.cFileName) < 0) { ok = false; break; }
        ok = (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ? copy_all(a, b) : CopyFileW(a, b, FALSE) != 0;
    } while (ok && FindNextFileW(f, &d));
    FindClose(f);
    return ok;
}

// The first start under a new name or in a new place: brings the data of `from` to `to`, all of it or
// nothing, and leaves `from` as it is. 1 when it did.
uint32_t az_adopt(const uint8_t *from, size_t fn, const uint8_t *to, size_t tn) {
    wchar_t a[1000], b[1000], part[1024];
    wide(from, fn, a, 1000);
    wide(to, tn, b, 1000);
    for (wchar_t *c = a; *c; c++) if (*c == L'/') *c = L'\\';
    for (wchar_t *c = b; *c; c++) if (*c == L'/') *c = L'\\';
    if (GetFileAttributesW(b) != INVALID_FILE_ATTRIBUTES || GetFileAttributesW(a) == INVALID_FILE_ATTRIBUTES) return 0;
    swprintf_s(part, 1024, L"%ls.part", b);
    return copy_all(a, part) && MoveFileExW(part, b, 0);
}

// Opens a web page in the user's browser.
void az_browse(const uint8_t *url, size_t n) {
    wchar_t w[512];
    wide(url, n, w, 512);
    if (!wcsncmp(w, L"https://", 8)) ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL);
}

// Starts the setup program that was downloaded and checked, to bring this folder up to date once this
// process has ended, and then to start the app again. The only other program the app ever starts.
uint32_t az_install(const uint8_t *setup, size_t n, uint32_t hidden) {
    wchar_t file[1024], dir[MAX_PATH], line[2048];
    wide(setup, n, file, 1024);
    for (wchar_t *c = file; *c; c++) if (*c == L'/') *c = L'\\';
    DWORD len = GetModuleFileNameW(NULL, dir, MAX_PATH);
    if (len == 0 || len >= MAX_PATH) return 0;
    *wcsrchr(dir, L'\\') = 0;
    swprintf_s(line, 2048, L"\"%ls\" --update \"%ls\" %lu%ls", file, dir, GetCurrentProcessId(), hidden ? L" --hidden" : L"");
    STARTUPINFOW s = { .cb = sizeof s };
    PROCESS_INFORMATION p;
    if (!CreateProcessW(file, line, NULL, NULL, FALSE, 0, NULL, NULL, &s, &p)) return 0;
    CloseHandle(p.hThread);
    CloseHandle(p.hProcess);
    return 1;
}
