// pack <folder> <out>: all files of a folder as one compressed block, for setup.c to carry.
// Layout before compression: "AZK1", u32 count, then for each file u16 length of its UTF-8 path, the path, u32 size, the bytes.
#include <windows.h>
#include <compressapi.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint8_t *all;
static size_t used, room;
static uint32_t count;

static void put(const void *p, size_t n) {
    while (used + n > room) { room = room ? room * 2 : 1 << 24; all = realloc(all, room); if (!all) exit(2); }
    memcpy(all + used, p, n);
    used += n;
}

static void walk(const wchar_t *root, const wchar_t *rel) {
    wchar_t find[1024], child[1024], full[1024];
    swprintf_s(find, 1024, L"%ls\\%ls*", root, rel);
    WIN32_FIND_DATAW d;
    HANDLE h = FindFirstFileW(find, &d);
    if (h == INVALID_HANDLE_VALUE) exit(3);
    do {
        if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..")) continue;
        swprintf_s(child, 1024, L"%ls%ls", rel, d.cFileName);
        if (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { wcscat_s(child, 1024, L"\\"); walk(root, child); continue; }
        swprintf_s(full, 1024, L"%ls\\%ls", root, child);
        FILE *f = _wfopen(full, L"rb");
        if (!f) exit(4);
        uint32_t size = d.nFileSizeLow;
        uint8_t *b = malloc(size + 1u);
        if (!b || d.nFileSizeHigh || fread(b, 1, size + 1u, f) != size) exit(5);
        fclose(f);
        char name[2048];
        uint16_t n = (uint16_t)(WideCharToMultiByte(CP_UTF8, 0, child, -1, name, 2048, NULL, NULL) - 1);
        put(&n, 2); put(name, n); put(&size, 4); put(b, size);
        free(b);
        count++;
    } while (FindNextFileW(h, &d));
    FindClose(h);
}

int wmain(int argc, wchar_t **argv) {
    if (argc != 3) return 1;
    put("AZK1", 4); put(&count, 4);
    walk(argv[1], L"");
    memcpy(all + 4, &count, 4);
    COMPRESSOR_HANDLE c;
    SIZE_T cap = used + 65536, got = 0;
    uint8_t *out = malloc(cap);
    if (!out || !CreateCompressor(COMPRESS_ALGORITHM_LZMS, NULL, &c) || !Compress(c, all, used, out, cap, &got)) return 6;
    FILE *f = _wfopen(argv[2], L"wb");
    if (!f || fwrite(out, 1, got, f) != got || fclose(f)) return 7;
    printf("%u files, %zu bytes, packed %zu\n", count, used, (size_t)got);
    return 0;
}
