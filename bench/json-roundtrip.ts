function run(n: number, parse: boolean) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({ id: i, name: "some example name", active: true, score: i * 2, tag: "bench", group: "group number " + i });
  }
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const text = JSON.stringify(rows);
    total += text.length;
    if (parse) total += JSON.parse(text).length;
  }
  console.log(total);
}
run(2000, true);
