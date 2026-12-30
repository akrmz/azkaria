// Runs the listening helper (tools/ear/ear.c), a program of its own, and carries lines between it and
// the app: what to do goes to its input, what it heard comes from its output. It is in a job that ends
// with the app, whatever happens to either. Everything but `listen` runs on the UI thread.
#ifndef UNICODE
#define UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <wchar.h>

void az_ear_wake(void);                      // win32.c: tells the UI thread that there are lines

static struct {
    HANDLE job, process, thread, in, out;
    SRWLOCK lock;
    volatile LONG woken;
    size_t used;
    char text[32768];                        // whole lines not collected yet
} ear;

static void add(const char *s, size_t n) {
    AcquireSRWLockExclusive(&ear.lock);
    // Nobody has collected for long: what is lost then is only how loud it was, or an old place.
    if (ear.used + n <= sizeof ear.text) { memcpy(ear.text + ear.used, s, n); ear.used += n; }
    ReleaseSRWLockExclusive(&ear.lock);
    if (!InterlockedExchange(&ear.woken, 1)) az_ear_wake();
}

static DWORD WINAPI listen(void *out) {
    static char line[2048];                  // there is only one helper
    size_t used = 0;
    DWORD n = 0;
    while (ReadFile((HANDLE)out, line + used, (DWORD)(sizeof line - used), &n, NULL) && n) {
        used += n;
        size_t end = used;
        while (end && line[end - 1] != '\n') end--;
        if (end) { add(line, end); memmove(line, line + end, used - end); used -= end; }
        else if (used == sizeof line) used = 0;
    }
    add("error gone\n", 11);
    return 0;
}

void az_ear_stop(void) {
    if (ear.job) TerminateJobObject(ear.job, 0);
    if (ear.thread) { WaitForSingleObject(ear.thread, 3000); CloseHandle(ear.thread); }
    if (ear.in) CloseHandle(ear.in);
    if (ear.out) CloseHandle(ear.out);
    if (ear.process) CloseHandle(ear.process);
    if (ear.job) CloseHandle(ear.job);
    ear.job = ear.process = ear.thread = ear.in = ear.out = NULL;
    ear.used = 0;
    ear.woken = 0;
}

static bool to_wide(const uint8_t *s, size_t n, wchar_t *out, int cap) {
    int len = n && n < 4000 ? MultiByteToWideChar(CP_UTF8, 0, (const char *)s, (int)n, out, cap - 1) : 0;
    out[len] = 0;
    for (wchar_t *c = out; *c; c++) if (*c == L'/') *c = L'\\';
    return len > 0;
}

// Starts the helper in `dir` on the models in `models`; 0 when it cannot be.
uint32_t az_ear_start(const uint8_t *dir, size_t dir_n, const uint8_t *models, size_t models_n) {
    static wchar_t near_dir[1024], d[1024], m[1024], cmd[4096], exe[1100];
    az_ear_stop();
    if (!to_wide(dir, dir_n, near_dir, 1024) || !to_wide(models, models_n, cmd, 1024)) return 0;
    if (!GetFullPathNameW(near_dir, 1024, d, NULL) || !GetFullPathNameW(cmd, 1024, m, NULL)) return 0;
    swprintf_s(exe, 1100, L"%ls\\AzkariaEar.exe", d);
    swprintf_s(cmd, 4096, L"\"%ls\" \"%ls\" \"%ls\"", exe, d, m);
    // For tests: a recording to hear in place of the microphone.
    wchar_t wav[1024];
    DWORD n = GetEnvironmentVariableW(L"AZKARIA_EAR_TEST", wav, 1024);
    if (n && n < 1024) { wcscat_s(cmd, 4096, L" \""); wcscat_s(cmd, 4096, wav); wcscat_s(cmd, 4096, L"\""); }

    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE in = NULL, out = NULL;
    PROCESS_INFORMATION p = {0};
    STARTUPINFOEXW si = {0};
    SIZE_T room = 0;
    bool ok = CreatePipe(&in, &ear.in, &sa, 0) && CreatePipe(&ear.out, &out, &sa, 65536);
    if (ok) {
        SetHandleInformation(ear.in, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(ear.out, HANDLE_FLAG_INHERIT, 0);
        ear.job = CreateJobObjectW(NULL, NULL);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {0};
        limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        ok = ear.job && SetInformationJobObject(ear.job, JobObjectExtendedLimitInformation, &limit, sizeof limit);
    }
    if (ok) {
        // It is given these two ends and no other handle of the app.
        HANDLE give[2] = { in, out };
        InitializeProcThreadAttributeList(NULL, 1, 0, &room);
        si.lpAttributeList = HeapAlloc(GetProcessHeap(), 0, room);
        si.StartupInfo.cb = sizeof si;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = in;
        si.StartupInfo.hStdOutput = si.StartupInfo.hStdError = out;
        ok = si.lpAttributeList && InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &room)
            && UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, give, sizeof give, NULL, NULL)
            && CreateProcessW(exe, cmd, NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, NULL, d, &si.StartupInfo, &p);
        if (si.lpAttributeList) HeapFree(GetProcessHeap(), 0, si.lpAttributeList);
    }
    if (in) CloseHandle(in);
    if (out) CloseHandle(out);
    if (ok) {
        ear.process = p.hProcess;
        ok = AssignProcessToJobObject(ear.job, p.hProcess);
        if (ok) { ResumeThread(p.hThread); ear.thread = CreateThread(NULL, 0, listen, ear.out, 0, NULL); } else TerminateProcess(p.hProcess, 1);
        CloseHandle(p.hThread);
    }
    if (!ok || !ear.thread) { az_ear_stop(); return 0; }
    return 1;
}

void az_ear_tell(const uint8_t *s, size_t n) {
    DWORD w;
    if (ear.in && n < 4000) { WriteFile(ear.in, s, (DWORD)n, &w, NULL); WriteFile(ear.in, "\n", 1, &w, NULL); }
}

// All whole lines that have come since the last time; how many bytes.
uint32_t az_ear_lines(uint8_t *out, size_t cap) {
    InterlockedExchange(&ear.woken, 0);
    AcquireSRWLockExclusive(&ear.lock);
    size_t n = ear.used <= cap ? ear.used : 0;
    memcpy(out, ear.text, n);
    ear.used = 0;
    ReleaseSRWLockExclusive(&ear.lock);
    return (uint32_t)n;
}
