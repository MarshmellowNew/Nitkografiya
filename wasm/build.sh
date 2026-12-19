#!/bin/sh
# Требуется clang с целью wasm32 и wasm-ld. Результат: js/calc.wasm
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -msimd128 -ffast-math -nostdlib -fno-builtin -fuse-ld=lld \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--allow-undefined -Wl,--initial-memory=1048576 -Wl,--max-memory=1073741824 \
  -o ../js/calc.wasm calc.c
