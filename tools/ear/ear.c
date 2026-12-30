// Azkaria's listening helper: hears a recitation from the microphone and tells the app, line by line, which
// word was said. It is a program of its own so that its memory goes when it is not needed, and so that a
// fault here cannot touch the app. It has no network code: what it hears is never written down or sent.
//
//   AzkariaEar.exe <folder of the engine> <folder of the models> [recording.wav]
//
// Tilawa's engine (tilawa/tilawa-embedded.js) runs in QuickJS, its two models in ONNX Runtime. The app writes
// `test …`, `fix …`, `hold`, `cut …`, `stop` or `quit` to the input; see ear.js for what they ask and what comes back,
// and `level <0-100>` for how loud it is. The input closing ends the program, so it never outlives the app.
// With a recording, that is heard in place of the microphone, for tests: as fast as it goes, or as fast as it was
// said when AZKARIA_EAR_PACE is set.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
#include <bcrypt.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#define COBJMACROS
#include <initguid.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include "ort/onnxruntime_c_api.h"
#include "quickjs/quickjs.h"

#define RATE 16000
#define PIECE 1600    // samples of a buffer of the microphone: a tenth of a second
#define BUFFERS 100   // ten seconds: the engine may be busy with what it heard before
#define MOST 512      // tensors of one run

static wchar_t engine_dir[MAX_PATH], model_dir[MAX_PATH];
static JSRuntime *rt;
static JSContext *ctx;

static void say(const char *f, ...) {
    va_list a;
    va_start(a, f);
    vprintf(f, a);
    va_end(a);
    putchar('\n');
    fflush(stdout);
}

static int fail(const char *what) { say("error %s", what); return 1; }

/// A whole file with a zero after it.
static char *slurp(const wchar_t *path, size_t *size) {
    FILE *f = _wfopen(path, L"rb");
    if (!f) return NULL;
    _fseeki64(f, 0, SEEK_END);
    long long n = _ftelli64(f);
    _fseeki64(f, 0, SEEK_SET);
    char *b = n >= 0 ? malloc((size_t)n + 1) : NULL;
    if (b && fread(b, 1, (size_t)n, f) != (size_t)n) { free(b); b = NULL; }
    fclose(f);
    if (b) { b[n] = 0; *size = (size_t)n; }
    return b;
}

// ---- The models

static const OrtApi *ort;
static OrtEnv *env;
static OrtMemoryInfo *cpu;
static OrtAllocator *heap;
typedef struct { OrtSession *s; size_t outs; char *out[MOST]; } Model;
static Model models[4];
static int model_count;

static int ort_bad(OrtStatus *st, char *why, size_t n) {
    if (!st) return 0;
    snprintf(why, n, "%s", ort->GetErrorMessage(st));
    ort->ReleaseStatus(st);
    return 1;
}
#define TRY(call) if (ort_bad(ort->call, why, sizeof why)) goto bad

static const char *start_ort(void) {
    static char why[300];
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\onnxruntime.dll", engine_dir);
    // Only our own copy: Windows has an older one under the same name.
    HMODULE m = LoadLibraryExW(path, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    const OrtApiBase *(ORT_API_CALL *base)(void) = m ? (void *)GetProcAddress(m, "OrtGetApiBase") : NULL;
    if (!base || !(ort = base()->GetApi(ORT_API_VERSION))) return "engine onnxruntime.dll";
    TRY(CreateEnv(ORT_LOGGING_LEVEL_ERROR, "ear", &env));
    ort_bad(ort->DisableTelemetryEvents(env), why, sizeof why);
    TRY(CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &cpu));
    TRY(GetAllocatorWithDefaultOptions(&heap));
    return NULL;
bad:
    return why;
}

/// `__model(key)`: the key names a folder by the model; here each is one file.
static JSValue js_model(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    char why[300] = "too many models";
    const char *key = JS_ToCString(c, argv[0]);
    if (!key) return JS_EXCEPTION;
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\%ls", model_dir, strstr(key, "vowels") ? L"vowels.onnx" : strstr(key, "verifier") ? L"verifier.onnx" : L"stream.onnx");
    JS_FreeCString(c, key);
    if (model_count == 4) return JS_ThrowInternalError(c, "%s", why);
    Model *m = &models[model_count];
    OrtSessionOptions *o = NULL;
    TRY(CreateSessionOptions(&o));
    TRY(SetIntraOpNumThreads(o, 1));
    TRY(SetInterOpNumThreads(o, 1));
    TRY(SetSessionGraphOptimizationLevel(o, ORT_ENABLE_ALL));
    TRY(CreateSession(env, path, o, &m->s));
    TRY(SessionGetOutputCount(m->s, &m->outs));
    if (m->outs > MOST) { snprintf(why, sizeof why, "too many outputs"); goto bad; }
    for (size_t i = 0; i < m->outs; i++) TRY(SessionGetOutputName(m->s, i, heap, &m->out[i]));
    ort->ReleaseSessionOptions(o);
    return JS_NewInt32(c, model_count++);
bad:
    if (o) ort->ReleaseSessionOptions(o);
    return JS_ThrowInternalError(c, "model: %s", why);
}

static void free_bytes(JSRuntime *r, void *opaque, void *p) { (void)r; (void)opaque; free(p); }

static uint32_t length_of(JSContext *c, JSValueConst a) {
    uint32_t n = 0;
    JSValue l = JS_GetPropertyStr(c, a, "length");
    JS_ToUint32(c, &n, l);
    JS_FreeValue(c, l);
    return n;
}

/// `__run(model, [{name, type, dims, data}])` answers the same for every output.
static JSValue js_run(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    char why[300] = "bad call";
    int32_t which = -1;
    JS_ToInt32(c, &which, argv[0]);
    uint32_t n = length_of(c, argv[1]);
    if (which < 0 || which >= model_count || n > MOST) return JS_ThrowInternalError(c, "%s", why);
    Model *m = &models[which];
    static const char *names[MOST];
    static OrtValue *in[MOST], *out[MOST];
    static JSValue held[MOST];
    memset(in, 0, sizeof in);
    memset(out, 0, sizeof out);
    memset(names, 0, sizeof names);
    for (uint32_t i = 0; i < n; i++) held[i] = JS_UNDEFINED;
    JSValue result = JS_UNDEFINED;
    for (uint32_t i = 0; i < n; i++) {
        JSValue t = held[i] = JS_GetPropertyUint32(c, argv[1], i);
        JSValue name = JS_GetPropertyStr(c, t, "name"), type = JS_GetPropertyStr(c, t, "type"), dims = JS_GetPropertyStr(c, t, "dims"), data = JS_GetPropertyStr(c, t, "data");
        names[i] = JS_ToCString(c, name);
        const char *kind = JS_ToCString(c, type);
        int64_t shape[8];
        uint32_t rank = length_of(c, dims);
        size_t size = 0;
        // The bytes belong to `t`, which is held until the run is over.
        uint8_t *p = JS_GetArrayBuffer(c, &size, data);
        for (uint32_t d = 0; d < rank && d < 8; d++) { JSValue x = JS_GetPropertyUint32(c, dims, d); JS_ToInt64(c, &shape[d], x); JS_FreeValue(c, x); }
        int wide = kind && !strcmp(kind, "int64"), sound = names[i] && kind && rank <= 8 && (p || !size) && (wide || !strcmp(kind, "float32"));
        OrtStatus *st = sound ? ort->CreateTensorWithDataAsOrtValue(cpu, p, size, shape, rank, wide ? ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64 : ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in[i]) : NULL;
        if (kind) JS_FreeCString(c, kind);
        JS_FreeValue(c, name); JS_FreeValue(c, type); JS_FreeValue(c, dims); JS_FreeValue(c, data);
        if (!sound || ort_bad(st, why, sizeof why)) goto bad;
    }
    TRY(Run(m->s, NULL, names, (const OrtValue *const *)in, n, (const char *const *)m->out, m->outs, out));
    result = JS_NewArray(c);
    for (size_t i = 0; i < m->outs; i++) {
        OrtTensorTypeAndShapeInfo *info = NULL;
        ONNXTensorElementDataType type;
        size_t rank, count;
        int64_t shape[8];
        void *from;
        TRY(GetTensorTypeAndShape(out[i], &info));
        ort_bad(ort->GetTensorElementType(info, &type), why, sizeof why);
        ort_bad(ort->GetDimensionsCount(info, &rank), why, sizeof why);
        if (rank > 8) rank = 8;
        ort_bad(ort->GetDimensions(info, shape, rank), why, sizeof why);
        ort_bad(ort->GetTensorShapeElementCount(info, &count), why, sizeof why);
        ort->ReleaseTensorTypeAndShapeInfo(info);
        int wide = type == ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64;
        if (!wide && type != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) { snprintf(why, sizeof why, "an output of type %d", (int)type); goto bad; }
        TRY(GetTensorMutableData(out[i], &from));
        size_t size = count * (wide ? 8 : 4);
        void *copy = malloc(size ? size : 1);
        if (!copy) { snprintf(why, sizeof why, "out of memory"); goto bad; }
        memcpy(copy, from, size);
        JSValue t = JS_NewObject(c), dims = JS_NewArray(c);
        for (size_t d = 0; d < rank; d++) JS_SetPropertyUint32(c, dims, (uint32_t)d, JS_NewInt64(c, shape[d]));
        JS_SetPropertyStr(c, t, "name", JS_NewString(c, m->out[i]));
        JS_SetPropertyStr(c, t, "type", JS_NewString(c, wide ? "int64" : "float32"));
        JS_SetPropertyStr(c, t, "dims", dims);
        JS_SetPropertyStr(c, t, "data", JS_NewArrayBuffer(c, copy, size, free_bytes, NULL, 0));
        JS_SetPropertyUint32(c, result, (uint32_t)i, t);
    }
    goto done;
bad:
    JS_FreeValue(c, result);
    result = JS_ThrowInternalError(c, "run: %s", why);
done:
    for (uint32_t i = 0; i < n; i++) {
        if (in[i]) ort->ReleaseValue(in[i]);
        if (names[i]) JS_FreeCString(c, names[i]);
        JS_FreeValue(c, held[i]);
    }
    for (size_t i = 0; i < m->outs; i++) if (out[i]) ort->ReleaseValue(out[i]);
    return result;
}

static JSValue js_release(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    int32_t which = -1;
    JS_ToInt32(c, &which, argv[0]);
    if (which >= 0 && which < model_count && models[which].s) { ort->ReleaseSession(models[which].s); models[which].s = NULL; }
    return JS_UNDEFINED;
}

// ---- What the model of the vowels hears: 80 bands of loudness, a hundred times a second (as Whisper prepares them)

enum { FRAME = 400, HOP = 160, BANDS = 80, BINS = FRAME / 2 + 1, LEAD = RATE * 2 / 5 };

/// A Fourier transform of 400 = 16 x 25 values.
static void fourier(const float *in, int n, int step, float *re, float *im) {
    static float c[FRAME], s[FRAME];
    if (!s[1]) for (int i = 0; i < FRAME; i++) { c[i] = (float)cos(2 * 3.14159265358979 * i / FRAME); s[i] = (float)sin(2 * 3.14159265358979 * i / FRAME); }
    int turn = FRAME / n;
    if (n % 2) {
        for (int k = 0; k < n; k++) {
            float a = 0, b = 0;
            for (int i = 0; i < n; i++) { int w = i * k % n * turn; a += in[i * step] * c[w]; b -= in[i * step] * s[w]; }
            re[k] = a; im[k] = b;
        }
        return;
    }
    int h = n / 2;
    float er[FRAME / 2], ei[FRAME / 2], or[FRAME / 2], oi[FRAME / 2];
    fourier(in, h, step * 2, er, ei);
    fourier(in + step, h, step * 2, or, oi);
    for (int k = 0; k < h; k++) {
        float a = or[k] * c[k * turn] + oi[k] * s[k * turn], b = oi[k] * c[k * turn] - or[k] * s[k * turn];
        re[k] = er[k] + a; im[k] = ei[k] + b;
        re[k + h] = er[k] - a; im[k + h] = ei[k] - b;
    }
}

static double band_at(int i) {
    double top = 15 + 27 * log(8) / log(6.4), m = top * i / (BANDS + 1);
    return m < 15 ? m * 200 / 3 : 1000 * exp((m - 15) * log(6.4) / 27);
}

/// `__mel(sound)`: 80 rows, with a little silence before and after the sound.
static JSValue js_mel(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    static float bands[BANDS][BINS], window[FRAME];
    if (!window[1]) {
        for (int i = 0; i < FRAME; i++) window[i] = (float)(0.5 - 0.5 * cos(2 * 3.14159265358979 * i / FRAME));
        for (int b = 0; b < BANDS; b++) {
            double lo = band_at(b), mid = band_at(b + 1), hi = band_at(b + 2);
            for (int k = 0; k < BINS; k++) {
                double f = (double)k * RATE / FRAME, up = (f - lo) / (mid - lo), down = (hi - f) / (hi - mid), v = up < down ? up : down;
                bands[b][k] = v > 0 ? (float)(v * 2 / (hi - lo)) : 0;
            }
        }
    }
    size_t size = 0;
    const float *pcm = (const float *)JS_GetArrayBuffer(c, &size, argv[0]);
    long n = (long)(size / 4), all = n + 2 * LEAD, frames = all / HOP / 2 * 2;
    if (!pcm || frames > 3000) return JS_ThrowInternalError(c, "too long a sound");
    float *out = malloc(sizeof(float) * BANDS * frames), most = -10;
    if (!out) return JS_ThrowInternalError(c, "out of memory");
    for (long t = 0; t < frames; t++) {
        float x[FRAME], re[FRAME], im[FRAME];
        for (int i = 0; i < FRAME; i++) {
            long at = t * HOP + i - FRAME / 2 - LEAD;
            x[i] = at >= 0 && at < n ? pcm[at] * window[i] : 0;
        }
        fourier(x, FRAME, 1, re, im);
        for (int k = 0; k < BINS; k++) re[k] = re[k] * re[k] + im[k] * im[k];
        for (int b = 0; b < BANDS; b++) {
            float e = 0;
            for (int k = 0; k < BINS; k++) e += bands[b][k] * re[k];
            e = log10f(e > 1e-10f ? e : 1e-10f);
            if (e > most) most = e;
            out[b * frames + t] = e;
        }
    }
    for (long i = 0; i < BANDS * frames; i++) out[i] = ((out[i] > most - 8 ? out[i] : most - 8) + 4) / 4;
    return JS_NewArrayBuffer(c, (uint8_t *)out, sizeof(float) * BANDS * frames, free_bytes, NULL, 0);
}

/// `__text(key)`: the reference, which came with the program.
static JSValue js_text(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc; (void)argv;
    wchar_t path[MAX_PATH];
    size_t n;
    swprintf(path, MAX_PATH, L"%ls\\ref-v6-45.json", engine_dir);
    char *b = slurp(path, &n);
    if (!b) return JS_ThrowInternalError(c, "ref-v6-45.json is missing");
    JSValue v = JS_NewStringLen(c, b, n);
    free(b);
    return v;
}

static JSValue js_say(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    const char *s = JS_ToCString(c, argv[0]);
    if (s) { say("%s", s); JS_FreeCString(c, s); }
    return JS_UNDEFINED;
}

static JSValue js_uuid(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc; (void)argv;
    uint8_t r[16];
    char s[37];
    BCryptGenRandom(NULL, r, sizeof r, BCRYPT_USE_SYSTEM_PREFERRED_RNG);
    r[6] = (r[6] & 15) | 64;
    r[8] = (r[8] & 63) | 128;
    snprintf(s, sizeof s, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12], r[13], r[14], r[15]);
    return JS_NewString(c, s);
}

// ---- A word out of a reciter's recording

static struct { short *pcm; size_t frames, room; int rate, channels; } tape;   // the recording as it is, unpacked

/// Unpacks a recording with Windows' own decoder, which some editions of Windows come without: hence by name.
static int unpack(const wchar_t *path) {
    static HRESULT (WINAPI *start)(ULONG, DWORD), (WINAPI *type_of)(IMFMediaType **), (WINAPI *reader_of)(LPCWSTR, IMFAttributes *, IMFSourceReader **);
    if (!reader_of) {
        HMODULE plat = LoadLibraryExW(L"mfplat.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32), rw = LoadLibraryExW(L"mfreadwrite.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!plat || !rw) return 0;
        start = (void *)GetProcAddress(plat, "MFStartup");
        type_of = (void *)GetProcAddress(plat, "MFCreateMediaType");
        CoInitializeEx(NULL, COINIT_MULTITHREADED);
        if (!start || !type_of || FAILED(start(MF_VERSION, MFSTARTUP_LITE))) return 0;
        reader_of = (void *)GetProcAddress(rw, "MFCreateSourceReaderFromURL");
        if (!reader_of) return 0;
    }
    IMFSourceReader *r = NULL;
    IMFMediaType *want = NULL, *is = NULL;
    const DWORD first = MF_SOURCE_READER_FIRST_AUDIO_STREAM;
    UINT32 rate = 0, channels = 0, bits = 0;
    int ok = 0;
    tape.frames = 0;
    if (FAILED(reader_of(path, NULL, &r)) || FAILED(type_of(&want))) goto done;
    IMFMediaType_SetGUID(want, &MF_MT_MAJOR_TYPE, &MFMediaType_Audio);
    IMFMediaType_SetGUID(want, &MF_MT_SUBTYPE, &MFAudioFormat_PCM);
    if (FAILED(IMFSourceReader_SetCurrentMediaType(r, first, NULL, want)) || FAILED(IMFSourceReader_GetCurrentMediaType(r, first, &is))) goto done;
    IMFMediaType_GetUINT32(is, &MF_MT_AUDIO_SAMPLES_PER_SECOND, &rate);
    IMFMediaType_GetUINT32(is, &MF_MT_AUDIO_NUM_CHANNELS, &channels);
    IMFMediaType_GetUINT32(is, &MF_MT_AUDIO_BITS_PER_SAMPLE, &bits);
    if (bits != 16 || channels < 1 || channels > 2 || rate < 8000 || rate > 96000) goto done;
    tape.rate = (int)rate;
    tape.channels = (int)channels;
    for (;;) {
        DWORD flags = 0, n = 0;
        IMFSample *s = NULL;
        IMFMediaBuffer *b = NULL;
        BYTE *from;
        if (FAILED(IMFSourceReader_ReadSample(r, first, 0, NULL, &flags, NULL, &s))) goto done;
        if (s && SUCCEEDED(IMFSample_ConvertToContiguousBuffer(s, &b)) && SUCCEEDED(IMFMediaBuffer_Lock(b, &from, NULL, &n))) {
            size_t more = n / (2 * channels), all = tape.frames + more;
            if (all * channels > tape.room) {
                size_t room = all * channels * 2;
                short *p = realloc(tape.pcm, room * 2);
                if (p) { tape.pcm = p; tape.room = room; } else more = 0;
            }
            memcpy(tape.pcm + tape.frames * channels, from, more * 2 * channels);
            tape.frames += more;
            IMFMediaBuffer_Unlock(b);
        }
        if (b) IMFMediaBuffer_Release(b);
        if (s) IMFSample_Release(s);
        if (flags & MF_SOURCE_READERF_ENDOFSTREAM) break;
        // The longest verse, read slowly, is a quarter of an hour.
        if (tape.frames > (size_t)rate * 1500) goto done;
    }
    ok = tape.frames > 0;
done:
    if (is) IMFMediaType_Release(is);
    if (want) IMFMediaType_Release(want);
    if (r) IMFSourceReader_Release(r);
    return ok;
}

static int path_of(JSContext *c, JSValueConst v, wchar_t *out) {
    const char *s = JS_ToCString(c, v);
    int n = s ? MultiByteToWideChar(CP_UTF8, 0, s, -1, out, 1024) : 0;
    if (s) JS_FreeCString(c, s);
    for (wchar_t *p = out; n && *p; p++) if (*p == L'/') *p = L'\\';
    return n > 1;
}

/// `__tape(path)`: the recording as the engine hears it, 16000 samples a second, or null.
static JSValue js_tape(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    static wchar_t path[1024];
    if (!path_of(c, argv[0], path) || !unpack(path)) return JS_NULL;
    double step = (double)tape.rate / RATE, reach = 12.0 * (step > 1 ? step : 1);
    size_t n = (size_t)((double)tape.frames / step);
    float *out = malloc(n * sizeof(float) + 4);
    if (!out) return JS_NULL;
    // The kernel at 512 places between two samples: a sinc under a Hann window.
    enum { FINE = 512 };
    int most = (int)reach + 1;
    float *k = malloc((size_t)(2 * most + 1) * FINE * sizeof(float));
    if (!k) { free(out); return JS_NULL; }
    double pass = step > 1 ? 0.94 / step : 0.94;
    for (int f = 0; f < FINE; f++) for (int i = -most; i <= most; i++) {
        double x = i - (double)f / FINE, a = 3.14159265358979 * x * pass;
        k[f * (2 * most + 1) + i + most] = (float)(fabs(x) >= reach ? 0 : (fabs(a) < 1e-9 ? 1 : sin(a) / a) * pass * (0.5 + 0.5 * cos(3.14159265358979 * x / reach)));
    }
    for (size_t j = 0; j < n; j++) {
        double at = (double)j * step;
        long long mid = (long long)at;
        const float *w = k + (int)((at - (double)mid) * FINE) * (2 * most + 1);
        float v = 0;
        for (int i = -most; i <= most; i++) {
            long long p = mid + i;
            if (p < 0 || p >= (long long)tape.frames) continue;
            const short *s = tape.pcm + p * tape.channels;
            v += w[i + most] * (tape.channels == 2 ? (float)(s[0] + s[1]) * 0.5f : (float)s[0]);
        }
        out[j] = v / 32768.0f;
    }
    free(k);
    return JS_NewArrayBuffer(c, (uint8_t *)out, n * sizeof(float), free_bytes, NULL, 0);
}

/// `__clip(path, from, to)`: writes that stretch of the last recording, in seconds, as a WAV that begins and ends softly.
static JSValue js_clip(JSContext *c, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc;
    static wchar_t path[1024];
    double from = 0, to = 0;
    JS_ToFloat64(c, &from, argv[1]);
    JS_ToFloat64(c, &to, argv[2]);
    if (!path_of(c, argv[0], path) || !tape.rate) return JS_FALSE;
    long long a = (long long)(from * tape.rate), b = (long long)(to * tape.rate), lead = tape.rate / 20;
    if (a < 0) a = 0;
    if (b > (long long)tape.frames) b = (long long)tape.frames;
    if (b - a < tape.rate / 20) return JS_FALSE;
    // A player may swallow the first moment, and the last.
    size_t frames = (size_t)(b - a + 4 * lead), bytes = frames * tape.channels * 2;
    short *pcm = calloc(frames, tape.channels * 2);
    if (!pcm) return JS_FALSE;
    long long in = tape.rate / 80, out = tape.rate / 40;
    for (long long i = 0; i < b - a; i++) {
        double g = i < in ? (double)i / in : b - a - i < out ? (double)(b - a - i) / out : 1;
        for (int ch = 0; ch < tape.channels; ch++) pcm[(i + lead) * tape.channels + ch] = (short)(tape.pcm[(a + i) * tape.channels + ch] * g);
    }
    struct { char riff[4]; uint32_t size; char wave[8]; uint32_t length; uint16_t kind, channels; uint32_t rate, second; uint16_t frame, bits; char data[4]; uint32_t bytes; } h =
        { "RIFF", (uint32_t)(36 + bytes), "WAVEfmt ", 16, 1, (uint16_t)tape.channels, (uint32_t)tape.rate, (uint32_t)(tape.rate * tape.channels * 2), (uint16_t)(tape.channels * 2), 16, "data", (uint32_t)bytes };
    memcpy(h.riff, "RIFF", 4); memcpy(h.wave, "WAVEfmt ", 8); memcpy(h.data, "data", 4);
    FILE *f = _wfopen(path, L"wb");
    int ok = f && fwrite(&h, 44, 1, f) == 1 && fwrite(pcm, 1, bytes, f) == bytes;
    if (f && fclose(f)) ok = 0;
    free(pcm);
    return JS_NewBool(c, ok);
}

// ---- The engine

static void settle(JSValue r) {
    if (JS_IsException(r)) {
        JSValue e = JS_GetException(ctx);
        const char *s = JS_ToCString(ctx, e);
        say("error %s", s ? s : "script");
        if (s) JS_FreeCString(ctx, s);
        JS_FreeValue(ctx, e);
    }
    JS_FreeValue(ctx, r);
    JSContext *c;
    int more;
    while ((more = JS_ExecutePendingJob(rt, &c)) != 0) if (more < 0) JS_FreeValue(c, JS_GetException(c));
}

static void call(const char *name, JSValue arg) {
    JSValue g = JS_GetGlobalObject(ctx), f = JS_GetPropertyStr(ctx, g, name);
    settle(JS_Call(ctx, f, g, 1, (JSValueConst *)&arg));
    JS_FreeValue(ctx, arg);
    JS_FreeValue(ctx, f);
    JS_FreeValue(ctx, g);
}

static int run_file(const wchar_t *name) {
    wchar_t path[MAX_PATH];
    size_t n;
    swprintf(path, MAX_PATH, L"%ls\\%ls", engine_dir, name);
    char *src = slurp(path, &n);
    if (!src) return 0;
    settle(JS_Eval(ctx, src, n, "engine", JS_EVAL_TYPE_GLOBAL));
    free(src);
    return 1;
}

static void hear(const float *pcm, size_t n) {
    void *copy = malloc(n * sizeof(float));
    if (!copy) return;
    memcpy(copy, pcm, n * sizeof(float));
    call("push", JS_NewArrayBuffer(ctx, copy, n * sizeof(float), free_bytes, NULL, 0));
}

// ---- The microphone

static HWAVEIN mic;
static HANDLE sound, told; // a buffer is full; the app has written
static WAVEHDR heads[BUFFERS];
static short pieces[BUFFERS][PIECE];
static int next_piece;

static void close_mic(void) {
    if (!mic) return;
    waveInReset(mic);
    for (int i = 0; i < BUFFERS; i++) waveInUnprepareHeader(mic, &heads[i], sizeof heads[i]);
    waveInClose(mic);
    mic = NULL;
}

static int open_mic(void) {
    WAVEFORMATEX f = { WAVE_FORMAT_PCM, 1, RATE, RATE * 2, 2, 16, 0 };
    close_mic();
    if (!waveInGetNumDevs()) { say("error mic none"); return 0; }
    if (waveInOpen(&mic, WAVE_MAPPER, &f, (DWORD_PTR)sound, 0, CALLBACK_EVENT) != MMSYSERR_NOERROR) { mic = NULL; say("error mic closed"); return 0; }
    memset(heads, 0, sizeof heads);
    for (int i = 0; i < BUFFERS; i++) {
        heads[i].lpData = (char *)pieces[i];
        heads[i].dwBufferLength = sizeof pieces[i];
        waveInPrepareHeader(mic, &heads[i], sizeof heads[i]);
        waveInAddBuffer(mic, &heads[i], sizeof heads[i]);
    }
    next_piece = 0;
    if (waveInStart(mic) != MMSYSERR_NOERROR) { close_mic(); say("error mic closed"); return 0; }
    return 1;
}

/// Takes every full buffer. How loud it was is told about five times a second.
static void take_sound(void) {
    static float pcm[BUFFERS * PIECE];
    static int since, loudest;
    size_t n = 0;
    while (mic && n + PIECE <= BUFFERS * PIECE && (heads[next_piece].dwFlags & WHDR_DONE)) {
        WAVEHDR *h = &heads[next_piece];
        int got = (int)(h->dwBytesRecorded / 2);
        for (int i = 0; i < got; i++) {
            int s = pieces[next_piece][i], a = s < 0 ? -s : s;
            if (a > loudest) loudest = a;
            pcm[n++] = (float)s / 32768.0f;
        }
        h->dwFlags &= ~WHDR_DONE;
        waveInAddBuffer(mic, h, sizeof *h);
        next_piece = (next_piece + 1) % BUFFERS;
        if (++since == 2) {
            // From -60 dB to full.
            double db = loudest > 0 ? 20.0 * log10(loudest / 32768.0) : -99.0;
            say("level %d", db < -60.0 ? 0 : (int)((db + 60.0) / 0.6));
            since = loudest = 0;
        }
    }
    if (n) hear(pcm, n);
}

// ---- What the app writes

static char words[4096];
static CRITICAL_SECTION lock;
static HANDLE taken;

static DWORD WINAPI read_app(void *arg) {
    (void)arg;
    static char line[4096];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\r\n")] = 0;
        EnterCriticalSection(&lock);
        strcpy(words, line);
        LeaveCriticalSection(&lock);
        SetEvent(told);
        WaitForSingleObject(taken, INFINITE);
    }
    // The app is gone; the engine may be in the middle of something.
    ExitProcess(0);
}

/// 16-bit mono at 16000 Hz, which tools/ear/test.py makes.
static float *read_wav(const wchar_t *path, size_t *count) {
    size_t n;
    char *b = slurp(path, &n);
    if (!b || n < 44) return NULL;
    size_t p = 12;
    while (p + 8 < n && memcmp(b + p, "data", 4)) p += 8 + *(uint32_t *)(b + p + 4);
    if (p + 8 >= n) return NULL;
    *count = (n - p - 8) / 2;
    float *out = malloc(*count * sizeof(float) + 1);
    for (size_t i = 0; out && i < *count; i++) out[i] = (float)((short *)(b + p + 8))[i] / 32768.0f;
    free(b);
    return out;
}

static int work(int argc, wchar_t **argv) {
    if (argc < 3) return fail("arguments");
    wcsncpy(engine_dir, argv[1], MAX_PATH - 1);
    wcsncpy(model_dir, argv[2], MAX_PATH - 1);
    const char *bad = start_ort();
    if (bad) return fail(bad);
    rt = JS_NewRuntime();
    JS_SetMaxStackSize(rt, 12 << 20);
    // The tables of the whole Quran are built once; collecting less often keeps up with the voice.
    JS_SetGCThreshold(rt, 64 << 20);
    ctx = JS_NewContext(rt);
    JSValue g = JS_GetGlobalObject(ctx);
    static const struct { const char *name; JSCFunction *f; } host[] = { { "__say", js_say }, { "__model", js_model }, { "__run", js_run }, { "__free", js_release }, { "__text", js_text }, { "__uuid", js_uuid }, { "__tape", js_tape }, { "__clip", js_clip }, { "__mel", js_mel } };
    for (size_t i = 0; i < sizeof host / sizeof *host; i++) JS_SetPropertyStr(ctx, g, host[i].name, JS_NewCFunction(ctx, host[i].f, host[i].name, 3));
    JS_FreeValue(ctx, g);
    if (!run_file(L"tilawa-embedded.js") || !run_file(L"reader.js") || !run_file(L"vowels.js") || !run_file(L"ear.js")) return fail("engine files");
    call("load", JS_UNDEFINED);

    size_t total = 0, from = 0;
    float *file = argc > 3 ? read_wav(argv[3], &total) : NULL;
    if (argc > 3 && !file) return fail("recording");
    int on = 0, paced = GetEnvironmentVariableW(L"AZKARIA_EAR_PACE", NULL, 0) > 0, holding = 0;
    for (;;) {
        HANDLE both[2] = { told, sound };
        int hearing = on && file && from < total;
        DWORD w = WaitForMultipleObjects(2, both, FALSE, hearing ? (paced ? PIECE * 3000 / RATE - 20 : 0) : INFINITE);
        if (w == WAIT_OBJECT_0) {
            static char line[4096];
            EnterCriticalSection(&lock);
            strcpy(line, words);
            LeaveCriticalSection(&lock);
            SetEvent(taken);
            if (!strcmp(line, "quit")) return 0;
            if (!strcmp(line, "stop")) {
                if (mic) take_sound();
                close_mic();
                on = 0;
                call("finish", JS_UNDEFINED);
            } else if (!strcmp(line, "hold")) {
                close_mic();
                holding = on;
                on = 0;
                call("begin", JS_NewString(ctx, line));
            } else if (!strncmp(line, "cut ", 4) || !strncmp(line, "care ", 5)) {
                call(line[1] == 'u' ? "cut" : "care", JS_NewString(ctx, line));
            } else if (!strcmp(line, "find") || !strncmp(line, "read ", 5) || !strncmp(line, "test ", 5) || !strncmp(line, "fix ", 4)) {
                // One listening may follow another without a gap in what is heard.
                if (!on && !holding) from = 0;
                holding = 0;
                call("begin", JS_NewString(ctx, line));
                on = on || file || open_mic();
            }
        } else if (w == WAIT_OBJECT_0 + 1) take_sound();
        else if (hearing) {
            size_t n = total - from < PIECE * 3 ? total - from : PIECE * 3;
            hear(file + from, n);
            from += n;
            if (from == total) { on = 0; call("finish", JS_UNDEFINED); }
        }
    }
}

static int count;
static wchar_t **args;
static DWORD WINAPI on_thread(void *arg) { (void)arg; return (DWORD)work(count, args); }

int wmain(int argc, wchar_t **argv) {
    count = argc;
    args = argv;
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    InitializeCriticalSection(&lock);
    told = CreateEventW(NULL, FALSE, FALSE, NULL);
    taken = CreateEventW(NULL, FALSE, FALSE, NULL);
    sound = CreateEventW(NULL, FALSE, FALSE, NULL);
    CloseHandle(CreateThread(NULL, 0, read_app, NULL, 0, NULL));
    // The engine calls itself deeply: a stack of its own size.
    HANDLE t = CreateThread(NULL, 16 << 20, on_thread, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
    WaitForSingleObject(t, INFINITE);
    DWORD code = 1;
    GetExitCodeThread(t, &code);
    ExitProcess(code);
}
