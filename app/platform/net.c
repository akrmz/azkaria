// The only code of the app that talks to the network, through Windows' own WinHTTP. It downloads
// lists of files the app asks for, one list at a time on one worker thread, and does nothing on its
// own. Only HTTPS, only from the hosts below, and no data about the user or the computer is sent.
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winhttp.h>
#include <bcrypt.h>
#include <shlobj.h>
#include <stdint.h>
#include <stdbool.h>
#include <wchar.h>

void az_net_wake(void);                      // win32.c: tells the UI thread to look at the state

enum { IDLE, RUNNING, DONE, FAILED, CANCELLED };
enum { E_NONE, E_CONNECTION, E_ANSWER, E_DISK };

// Where a list may point. GitHub and Hugging Face answer a download with a redirect to their own storage.
static const wchar_t *const kHosts[] = { L"everyayah.com", L"api.github.com", L"github.com", L"huggingface.co" };

static struct {
    HANDLE thread, stop;
    wchar_t *list;                           // "url\tpath\n"...
    volatile LONG state, error, done, total;
    volatile LONG64 bytes, size;             // of everything so far, and of the file under way
} net;

static bool stopping(DWORD ms) { return WaitForSingleObject(net.stop, ms) == WAIT_OBJECT_0; }

static bool allowed(const wchar_t *host) {
    for (size_t i = 0; i < sizeof kHosts / sizeof *kHosts; i++) if (!_wcsicmp(host, kHosts[i])) return true;
    return false;
}

static void make_folder_of(const wchar_t *path) {
    wchar_t dir[1024];
    wcscpy_s(dir, 1024, path);
    wchar_t *cut = wcsrchr(dir, L'\\');
    if (cut) { *cut = 0; SHCreateDirectoryExW(NULL, dir, NULL); }
}

// One file to `path`, through a neighbour that takes its name only when all of it has arrived.
static int get(HINTERNET session, HINTERNET *conn, wchar_t *conn_host, const wchar_t *url, const wchar_t *path) {
    wchar_t host[128], object[1024], part[1040];
    URL_COMPONENTS u = { .dwStructSize = sizeof u, .lpszHostName = host, .dwHostNameLength = 128, .lpszUrlPath = object, .dwUrlPathLength = 1024 };
    if (!WinHttpCrackUrl(url, 0, 0, &u) || u.nScheme != INTERNET_SCHEME_HTTPS || !allowed(host)) return E_ANSWER;
    if (!*conn || _wcsicmp(host, conn_host)) {
        if (*conn) WinHttpCloseHandle(*conn);
        *conn = WinHttpConnect(session, host, INTERNET_DEFAULT_HTTPS_PORT, 0);
        wcscpy_s(conn_host, 128, host);
        if (!*conn) return E_CONNECTION;
    }
    HINTERNET q = WinHttpOpenRequest(*conn, L"GET", object, NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
    if (!q) return E_CONNECTION;
    int r = E_CONNECTION;
    HANDLE f = INVALID_HANDLE_VALUE;
    DWORD status = 0, len = sizeof status;
    DWORD no_cookies = WINHTTP_DISABLE_COOKIES;
    WinHttpSetOption(q, WINHTTP_OPTION_DISABLE_FEATURE, &no_cookies, sizeof no_cookies);
    if (!WinHttpSendRequest(q, WINHTTP_NO_ADDITIONAL_HEADERS, 0, NULL, 0, 0, 0) || !WinHttpReceiveResponse(q, NULL)) goto end;
    if (!WinHttpQueryHeaders(q, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, NULL, &status, &len, NULL)) goto end;
    if (status != 200) { r = status >= 500 ? E_CONNECTION : E_ANSWER; goto end; }
    wchar_t text[32] = L"";
    len = sizeof text;
    int64_t want = -1, got = 0;
    if (WinHttpQueryHeaders(q, WINHTTP_QUERY_CONTENT_LENGTH, NULL, text, &len, NULL)) want = _wcstoi64(text, NULL, 10);
    InterlockedExchange64(&net.size, want > 0 ? want : 0);
    make_folder_of(path);
    swprintf_s(part, 1040, L"%ls.part", path);
    f = CreateFileW(part, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (f == INVALID_HANDLE_VALUE) { r = E_DISK; goto end; }
    static uint8_t buf[65536];               // there is only one worker
    for (;;) {
        DWORD n = 0, w = 0;
        if (stopping(0) || !WinHttpReadData(q, buf, sizeof buf, &n)) goto end;
        if (!n) break;
        if (!WriteFile(f, buf, n, &w, NULL) || w != n) { r = E_DISK; goto end; }
        got += n;
        InterlockedAdd64(&net.bytes, n);
    }
    if (got == 0 || (want >= 0 && got != want)) goto end;
    CloseHandle(f);
    f = INVALID_HANDLE_VALUE;
    r = MoveFileExW(part, path, MOVEFILE_REPLACE_EXISTING) ? E_NONE : E_DISK;
end:
    if (f != INVALID_HANDLE_VALUE) { CloseHandle(f); DeleteFileW(part); }
    WinHttpCloseHandle(q);
    return r;
}

static DWORD WINAPI work(void *unused) {
    (void)unused;
    HINTERNET conn = NULL, s = WinHttpOpen(L"Azkaria", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    // Security software may hold back the first connection of a program it does not know; more than
    // ten seconds were measured.
    if (s) WinHttpSetTimeouts(s, 10000, 30000, 15000, 20000);
    wchar_t host[128] = L"";
    int err = s ? E_NONE : E_CONNECTION;
    for (wchar_t *line = net.list; !err && *line && !stopping(0);) {
        wchar_t *end = wcschr(line, L'\n'), *tab = wcschr(line, L'\t');
        if (!end || !tab || tab > end) break;
        *end = *tab = 0;
        bool again = tab[1] == L'!';         // "!path" replaces a file that is already there
        const wchar_t *path = tab + (again ? 2 : 1);
        if (again || GetFileAttributesW(path) == INVALID_FILE_ATTRIBUTES) {
            for (int tries = 0; tries < 3; tries++) {
                err = get(s, &conn, host, line, path);
                if (err != E_CONNECTION || stopping(1500u * (tries + 1u))) break;
            }
        }
        if (!err) { InterlockedIncrement(&net.done); az_net_wake(); }
        line = end + 1;
    }
    if (conn) WinHttpCloseHandle(conn);
    if (s) WinHttpCloseHandle(s);
    InterlockedExchange(&net.error, err);
    InterlockedExchange(&net.state, stopping(0) ? CANCELLED : err ? FAILED : DONE);
    az_net_wake();
    return 0;
}

// Waits for the worker, which has been told to stop or has finished.
static void rest(void) {
    if (net.thread) { WaitForSingleObject(net.thread, INFINITE); CloseHandle(net.thread); net.thread = NULL; }
    if (net.list) { HeapFree(GetProcessHeap(), 0, net.list); net.list = NULL; }
}

// Starts on a list of lines "url<TAB>path"; 0 when another is under way. Files already there are kept.
uint32_t az_fetch(const uint8_t *text, size_t n) {
    if (net.state == RUNNING || !n || n > 4000000) return 0;
    rest();
    if (!net.stop) net.stop = CreateEventW(NULL, TRUE, FALSE, NULL);
    int len = MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)n, NULL, 0);
    net.list = (wchar_t *)HeapAlloc(GetProcessHeap(), 0, ((size_t)len + 1) * sizeof(wchar_t));
    if (!net.list || !net.stop) return 0;
    MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)n, net.list, len);
    net.list[len] = 0;
    LONG total = 0;
    bool in_path = false;
    for (wchar_t *c = net.list; *c; c++) {
        if (*c == L'\t') in_path = true;
        else if (*c == L'\n') { in_path = false; total++; }
        else if (in_path && *c == L'/') *c = L'\\';
    }
    ResetEvent(net.stop);
    net.done = net.error = 0;
    net.total = total;
    net.bytes = net.size = 0;
    net.state = RUNNING;
    net.thread = CreateThread(NULL, 0, work, NULL, 0, NULL);
    if (!net.thread) net.state = IDLE;
    return net.thread != NULL;
}

// state, files done, files in all, bytes received, size of the file under way, error.
void az_fetch_state(int64_t *out, size_t n) {
    if (n < 6) return;
    out[0] = net.state; out[1] = net.done; out[2] = net.total; out[3] = net.bytes; out[4] = net.size; out[5] = net.error;
}

void az_fetch_cancel(void) { if (net.stop) SetEvent(net.stop); }

// At the end of the app. A file under way is dropped.
void az_net_close(void) { az_fetch_cancel(); if (net.thread) WaitForSingleObject(net.thread, 1500); }

// The SHA-256 of a file; 0 when it cannot be read.
uint32_t az_sha256(const uint8_t *path, size_t n, uint8_t *out, size_t cap) {
    wchar_t file[1024];
    int len = MultiByteToWideChar(CP_UTF8, 0, (const char *)path, (int)n, file, 1023);
    file[len] = 0;
    HANDLE f = cap >= 32 && len > 0 ? CreateFileW(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL) : INVALID_HANDLE_VALUE;
    if (f == INVALID_HANDLE_VALUE) return 0;
    BCRYPT_HASH_HANDLE h = NULL;
    bool ok = BCRYPT_SUCCESS(BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &h, NULL, 0, NULL, 0, 0));
    static uint8_t buf[65536];               // called on the UI thread only
    DWORD got = 0;
    while (ok && (ok = ReadFile(f, buf, sizeof buf, &got, NULL) != 0) && got) ok = BCRYPT_SUCCESS(BCryptHashData(h, buf, got, 0));
    ok = ok && BCRYPT_SUCCESS(BCryptFinishHash(h, out, 32, 0));
    if (h) BCryptDestroyHash(h);
    CloseHandle(f);
    return ok;
}
