#include "libinit.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static int called, mode;
static int start(void *ctx, double id, uint8_t *out) {
    assert(ctx == &called && id == 42 && ++called == 1);
    *out = (uint8_t)mode;
    return mode == 3;
}

int main(int argc, char **argv) {
    assert(argc == 2);
    mode = argv[1][0] - '0';
    vein_host host = { .userdata = &called, .host_onStart = start };
    int status = vein_embed_init(&host);
    assert(called == 1);
    double n = -1;
    if (mode == 1) {
        assert(status == VEIN_OK);
        const uint8_t bytes[] = {99};
        assert(vein_export_readByte(bytes, 1, &n) == VEIN_OK && n == 99);
        assert(vein_export_badMessage() == VEIN_ERR_EXCEPTION);
        assert(strstr(vein_embed_last_error(), "string conversion failed"));
        assert(vein_export_hello(&n) == VEIN_OK && n == 17);
        assert(!vein_embed_last_error()[0]);
        assert(vein_embed_close() == VEIN_OK);
    } else {
        const char *why = mode == 0 ? "start refused" : mode == 2 ? "invalid host call" : "host callback";
        assert(status == VEIN_ERR_EXCEPTION && strstr(vein_embed_last_error(), why));
        assert(vein_export_hello(&n) == VEIN_ERR_STATE && n == -1);
        assert(vein_embed_close() == VEIN_ERR_STATE);
    }
    assert(vein_embed_init(&host) == VEIN_ERR_STATE && called == 1);
    printf("init mode %d passed\n", mode);
    return 0;
}
