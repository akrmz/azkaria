// Runs scripts in the helper's JavaScript engine, for the tests of reader.js, from the project's folder:
//   test.exe tools/ear/reader.js tools/ear/reader_test.js
// The scripts have `read(path)` and `print(line)`. Built like ear.c, without its libraries.
#include <stdio.h>
#include <stdlib.h>
#include "quickjs/quickjs.h"

static char *load(const char *path, size_t *size) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    *size = ftell(f);
    rewind(f);
    char *text = calloc(*size + 1, 1);
    fread(text, 1, *size, f);
    fclose(f);
    return text;
}

static JSValue js_read(JSContext *ctx, JSValueConst self, int n, JSValueConst *arg) {
    (void)self; (void)n;
    size_t size = 0;
    const char *path = JS_ToCString(ctx, arg[0]);
    char *text = load(path, &size);
    JS_FreeCString(ctx, path);
    JSValue out = text ? JS_NewStringLen(ctx, text, size) : JS_NULL;
    free(text);
    return out;
}

static JSValue js_print(JSContext *ctx, JSValueConst self, int n, JSValueConst *arg) {
    (void)self; (void)n;
    const char *line = JS_ToCString(ctx, arg[0]);
    puts(line);
    JS_FreeCString(ctx, line);
    return JS_UNDEFINED;
}

int main(int argc, char **argv) {
    JSRuntime *rt = JS_NewRuntime();
    JSContext *ctx = JS_NewContext(rt);
    JSValue g = JS_GetGlobalObject(ctx);
    JS_SetPropertyStr(ctx, g, "read", JS_NewCFunction(ctx, js_read, "read", 1));
    JS_SetPropertyStr(ctx, g, "print", JS_NewCFunction(ctx, js_print, "print", 1));
    for (int i = 1; i < argc; i++) {
        size_t size = 0;
        char *text = load(argv[i], &size);
        if (!text) { printf("no %s\n", argv[i]); return 1; }
        if (JS_IsException(JS_Eval(ctx, text, size, argv[i], JS_EVAL_TYPE_GLOBAL))) {
            const char *what = JS_ToCString(ctx, JS_GetException(ctx));
            puts(what ? what : "error");
            return 1;
        }
        free(text);
    }
    return 0;
}
