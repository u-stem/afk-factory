import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

const cpu = process.cpuUsage();
const start = performance.now();
preparePostText("*_".repeat(5_000), { folders: [], userName: "" }, "block");
const wall = performance.now() - start;
const { user, system } = process.cpuUsage(cpu);
console.log(
  `wall ${Math.round(wall)} cpu ${Math.round((user + system) / 1000)}`,
);
