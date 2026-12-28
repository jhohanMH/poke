import { crops, development, loadSamples, type Labels } from "./lib/live-samples";
import { DEMO_STEPS } from "@/demo/scenario";
import { parseAmount } from "@/vision/amount-reader";
import { TableReader, type Field } from "@/vision/live-table";
import { truth, seatCode } from "./lib/dataset";

function measure(name: string, file: string, samples: Record<string, Labels>, real: boolean) {
  const counts: Record<string, {correct: number; rejected: number; wrong: number}> = {};
  const reader = new TableReader();
  for (const [t, labels] of Object.entries(samples)) {
    const { amounts, rejected } = reader.read(crops(file, Number(t)), true);
    for (const field of Object.keys(labels) as Field[]) {
      const want = parseAmount(labels[field]!);
      if (want === null) throw Error("Anotación inválida");
      const result = amounts[field] === undefined ? "rejected" : amounts[field] === want ? "correct" : "wrong";
      const kind = field.length === 1 ? "rival" : field;
      const groups = [kind, "total"];
      if (real) {
        groups.push(development(name, Number(t)) ? "dev" : "val");
        const hand = truth.hands.find(h => h.rec === name && h.from <= Number(t) && h.to >= Number(t));
        const flop = hand && Object.entries(hand.seen).find(([, n]) => n >= 3);
        if (flop && Number(t) >= Number(flop[0])) groups.push("postflop", "postflop-" + kind);
      }
      for (const g of groups) (counts[g] ??= {correct:0, rejected:0, wrong:0})[result]++;
      if (result !== "correct") console.log(name, t, field, result, amounts[field], rejected.find(r=>r.startsWith(field+"=")));
    }
    if (!real && amounts.call !== undefined) throw Error("La demo no tiene botón de pago");
  }
  console.log(name, Object.keys(samples).length, "fotogramas");
  console.table(counts);
}

const demo: Record<string, Labels> = {};
let time = 0;
for (const step of DEMO_STEPS) {
  if (step.board && !step.stacked) {
    const labels: Labels = {};
    if (step.pot) labels.pot = step.pot;
    if (step.stack) labels.stack = step.stack;
    for (const [index, seat] of Object.entries(step.seats ?? {})) labels[seatCode(Number(index)+1) as Field] = seat!.stack;
    demo[(time + step.seconds/2).toFixed(3)] = labels;
  }
  time += step.seconds;
}
for (const ext of ["mp4", "webm"]) measure(ext, "public/demo/demo." + ext, demo, false);
for (const [i, name] of ["v1", "v2"].entries()) {
  const file = process.argv[i+2];
  if (!file) continue;
  measure(name, file, await loadSamples(file, name), true);
}
