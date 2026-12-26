import { monotonicNs } from "vein:time";

// The Cartesian product yields one million distinct 80-byte results.
// Consume both halves immediately so this fits in the default heap.
const left: string[] = [];
const right: string[] = [];
for (let i = 0; i < 1000; i++) {
  left.push("a".repeat(36) + (1000 + i));
  right.push("b".repeat(36) + (1000 + i));
}
let sum = 0;
const start = monotonicNs();
for (let i = 0; i < 1000; i++) {
  for (let j = 0; j < 1000; j++) {
    const s = left[i] + right[j];
    sum += s.charCodeAt(39) + s.charCodeAt(79);
  }
}
console.log(sum, monotonicNs() - start);
