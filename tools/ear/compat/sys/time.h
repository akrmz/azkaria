// What QuickJS wants of <sys/time.h>, which Windows' own C library does not have.
#pragma once
#include <stdint.h>
#include <malloc.h>
struct timeval { long tv_sec; long tv_usec; };
__declspec(dllimport) void __stdcall GetSystemTimePreciseAsFileTime(void *);
static inline int gettimeofday(struct timeval *tv, void *zone) {
    uint64_t t;
    (void)zone;
    GetSystemTimePreciseAsFileTime(&t);
    t = t / 10 - 11644473600000000ull;
    tv->tv_sec = (long)(t / 1000000);
    tv->tv_usec = (long)(t % 1000000);
    return 0;
}
