/* Build queue.ts with --staticlib -o libqueue.a. Run with and without GC stress. */
#define _POSIX_C_SOURCE 200809L
#include "libqueue.h"
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define CHECK(test) do { \
    if (!(test)) { \
        fprintf(stderr, "queue.c:%d: %s failed (%s)\n", __LINE__, #test, vein_embed_last_error()); \
        return 1; \
    } \
} while (0)

static unsigned count;
static int record(void *ctx, double value) {
    (void)ctx;
    ++count;
    return value == (count <= 1100 ? count + 7 : count - 1100) ? 0 : 1;
}

int main(void) {
    vein_host host = { .host_recordEvent = record };
    int pending = -1;
    double result = 0;
    CHECK(vein_embed_init(&host) == VEIN_OK);
    CHECK(vein_embed_step(&pending) == VEIN_OK && !pending);

    CHECK(vein_export_fillQueue(7) == VEIN_OK && count == 0);
    CHECK(vein_embed_step(&pending) == VEIN_OK && pending && count == 1024);
    CHECK(vein_export_pressure(&result) == VEIN_OK && result == 32);
    CHECK(vein_embed_step(&pending) == VEIN_OK && !pending && count == 1100);

    CHECK(vein_export_microFailure() == VEIN_OK);
    CHECK(vein_embed_step(&pending) == VEIN_ERR_EXCEPTION && count == 1100);
    CHECK(strstr(vein_embed_last_error(), "micro failure"));
    CHECK(vein_embed_step(&pending) == VEIN_OK && !pending && count == 1101);
    CHECK(!*vein_embed_last_error());

    CHECK(vein_export_rejection() == VEIN_OK);
    CHECK(vein_embed_step(&pending) == VEIN_ERR_EXCEPTION && count == 1102);
    CHECK(strstr(vein_embed_last_error(), "unhandled failure"));
    CHECK(vein_embed_step(&pending) == VEIN_OK && !pending && count == 1102);

    CHECK(vein_export_timerFailure() == VEIN_OK);
    /* Let both timers become due before the host hands control to JS. */
    struct timespec delay = { .tv_nsec = 20000000 };
    while (nanosleep(&delay, &delay) < 0) CHECK(errno == EINTR);
    CHECK(vein_embed_step(&pending) == VEIN_ERR_EXCEPTION && count == 1102);
    CHECK(strstr(vein_embed_last_error(), "timer failure"));
    CHECK(vein_embed_step(&pending) == VEIN_OK && !pending && count == 1103);

    /* A blocked pump would sleep for a minute. Close must discard both queues. */
    CHECK(vein_export_future() == VEIN_OK);
    alarm(5);
    CHECK(vein_embed_step(&pending) == VEIN_OK && pending && count == 1103);
    CHECK(vein_export_fillQueue(0) == VEIN_OK);
    CHECK(vein_embed_close() == VEIN_OK && count == 1103);
    alarm(0);
    CHECK(vein_embed_step(&pending) == VEIN_ERR_STATE);
    CHECK(vein_export_microFailure() == VEIN_ERR_STATE);
    CHECK(vein_embed_close() == VEIN_ERR_STATE);
    CHECK(vein_embed_init(&host) == VEIN_ERR_STATE);
    puts("EMBED_QUEUE_OK");
    return 0;
}
