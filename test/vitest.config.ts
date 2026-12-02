import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Catatan soal budget waktu.
 *
 * Runner CI `windows-latest` hanya punya 2 vCPU, sementara `maxWorkers: 2`
 * membuat dua file test berjalan bersamaan. Beberapa suite di repo ini
 * melakukan kerja berat di dalam proses yang sama — dua kompilasi `tsc` penuh,
 * buka/tutup SQLite berulang, `mkdtemp` + fixture git + reindex brain — jadi
 * budget default Vitest (test 30s, hook 10s) bisa terlampaui bukan karena
 * logika test salah, tapi karena runner kehabisan CPU.
 *
 * Timeout di bawah adalah plafon keamanan, bukan target. Test yang benar-benar
 * hang tetap gagal; ini hanya memberi ruang lebih di mesin lambat.
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    testTimeout: 120_000,
    hookTimeout: 60_000,
    maxWorkers: 2,
    include: ["tests/**/*.test.ts", "test/**/*.test.ts"],
  },
});
