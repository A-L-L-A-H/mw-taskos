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

/**
 * Noise git yang bocor ke log test.
 *
 * Fixture menyalin berkas worktree lewat `git add`/`git commit`, dan pada
 * mesin Windows `core.autocrlf=true` (global) membuat Git mencetak ratusan
 * baris `warning: ... LF will be replaced by CRLF` ke stderr — output yang
 * diwarisi proses anak (`execSync` tanpa `stdio`) sehingga membanjiri ringkasan
 * Vitest tanpa menandai test apa pun gagal.
 *
 * `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_n` / `GIT_CONFIG_VALUE_n` menyuntikkan
 * konfigurasi sebagai setara flag `-c`, berlaku untuk SEMUA proses git anak
 * yang diwarisi dari environment ini — tanpa menyentuh satu pun file test, dan
 * tanpa menimpa config repo lokal yang memang diset eksplisit oleh fixture.
 *
 * - `core.autocrlf=false`  → hilangkan warning konversi baris.
 * - `advice.detachedHead=false` → hilangkan saran "detached HEAD" yang sama
 *   saja sudah dibungkus `--quiet` di helper `git-fixture`.
 * - `GIT_CONFIG_NOSYSTEM=1` → jangan baca config system-wide host.
 *
 * Env ini HANYA memengaruhi proses test (Vitest menyalakannya ke anak), bukan
 * build/publish/CI yang berjalan lewat `bun run <script>` biasa.
 *
 * `TMPDIR`/`TEMP`/`TMP` tidak lagi di-hardcode ke path host developer
 * (`C:\Users\<user>\AppData\Local\Temp`), karena path itu tidak ada di GitHub
 * Actions runner (`runneradmin`) maupun di container Linux — hasilnya setiap
 * fixture `mkdtemp` gagal dengan ENOENT dan seluruh suite ikut gagal.
 * Sekarang temp root diambil dari `os.tmpdir()`, yang selalu menunjuk direktori
 * temp yang benar-benar ada di platform saat ini.
 */
import { tmpdir } from "node:os";

const windowsTemp = process.platform === "win32" ? tmpdir() : "";
const quietGitEnv: Record<string, string> = {
  ...(windowsTemp ? { TMPDIR: windowsTemp, TEMP: windowsTemp, TMP: windowsTemp } : {}),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "4",
  GIT_CONFIG_KEY_0: "core.autocrlf",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "advice.detachedHead",
  GIT_CONFIG_VALUE_1: "false",
  GIT_CONFIG_KEY_2: "advice.defaultBranchName",
  GIT_CONFIG_VALUE_2: "false",
  GIT_CONFIG_KEY_3: "init.defaultBranch",
  GIT_CONFIG_VALUE_3: "dev",
};

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
    maxWorkers: 2,
    include: ["tests/**/*.test.ts", "test/**/*.test.ts"],
    env: quietGitEnv,
  },
});
