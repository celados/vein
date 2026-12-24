#include "libbudget.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static size_t phase(int bytes, int calls, int polls) {
    for (int i = 0; i < calls; ++i) {
        double n;
        assert(vein_export_tick(bytes, &n) == VEIN_OK && n == 17);
        for (int j = 0; j < polls; ++j) {
            int pending;
            assert(vein_embed_step(&pending) == VEIN_OK && !pending);
        }
    }
    return vein_embed_nursery_budget_bytes();
}

int main(int argc, char **argv) {
    assert(argc == 3);
    int polls = atoi(argv[1]);
    size_t fixed = (size_t)atoi(argv[2]) * 1024;
    size_t small = fixed ? fixed : 1u << 20;
    assert(vein_embed_init(NULL) == VEIN_OK);
    assert(phase(128, 50000, polls) == small);
    // The middle range must hold both a small and a large budget.
    assert(phase(6144, 12000, polls) == small);
    size_t high = phase(12288, 12000, polls);
    assert(fixed ? high == fixed : high > small);
    assert(phase(6144, 12000, polls) == high);
    assert(phase(2048, 60000, polls) == small);
    assert(vein_embed_close() == VEIN_OK);
    printf("budget passed with %d polls and %zu fixed bytes\n", polls, fixed);
}
