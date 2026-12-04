/**
 * CLI Help Text & Usage Formatting
 *
 * Extracted from cli.ts for maintainability.
 */

export function printHelp(): void {
  process.stdout.write(
    [
      "plan-taskos — TaskOS: Buku Gambar 24 Crayon (Cognitive WorkGraph OS CLI)",
      "Mewarnai di dalam garis. Satu binary, 24 AI agent, nol coretan nyasar.",
      "",
      "Usage: plan-taskos <command> [args] [flags]",
      "",
      "1. Mulai Dari Sini (Buka Kotak Crayon):",
      "  setup [--port 4550] [--dry-run] [--uninstall] [--no-service]",
      "                                  siapin meja: scan repo, AI, skills, MCP & autostart",
      "  serve [--port 4550] [--daemon] [--if-not-running] [--open]",
      "                                  buka panggung Observatory UI + Magpie AI lokal",
      "  init <plan-id> --title <t>      buka halaman buku gambar baru (.plan bundle)",
      "  status [plan-id]                cek progres mewarnai, lease, & tugas siap garap",
      "  doctor                          cek kesehatan kelas (brain/proof/DAG/leases)",
      "",
      "2. Buka Halaman & Mewarnai di Dalam Garis (Plan & Eksekusi):",
      "  wave add <plan-id> --id <W>     tambah bab/wave JSON + spec markdown",
      "  task add <plan-id> --wave <W>   tambah mikro-tugas + garis batas file",
      "  compile-spec [plan-id] --from   rakit blueprint JSON jadi satu buku gambar utuh",
      "  lint [plan-id]                  cek garis batas, konflik kepemilikan, & siklus",
      "  dag [plan-id]                   lihat peta tugas, frontier, & Boss Critical Path",
      "  preflight [files...] [--strict] cek rautan: blast radius & jebakan masa lalu",
      "  next [plan-id] [--claim]        ambil 1 tugas siap garap (O(1) micro-brief)",
      "  claim <task-id>                 pegang crayon & kunci tugas biar gak rebutan",
      "  verify <task-id>                cek kerapian: jalankan perintah verifikasi tugas",
      "  complete <task-id> [--commit]   kasih Stempel Bintang 100 (proof) + commit rapi",
      "  fail <task-id> --reason <m>     catat kalau coretan gagal & butuh ulang",
      "  block <task-id> --reason <m>    tandai tugas lagi ketahan (blocked)",
      "  impact <file-or-urn>            cek efek domino 2-hop kalau file ini dicoret",
      "  recall <query>                  cari ingatan kelas (hybrid BM25 + Ollama Brain)",
      "",
      "3. Pameran & Kotak Crayon 24 Warna (Swarm, Live & AI):",
      "  autopilot [plan-id] [--dry-run] bagiin crayon otomatis ke swarm tanpa tabrakan",
      "  swarm <title|add|post|read|wait|status|model|thread|monitor|kill|runtimes>",
      "                                  panggung multi-agent swarm universal",
      "  mesh <who|announce|post|read|wait>",
      "                                  papan pesan, presence & reactive watcher lintas-project",
      "  export-swarm [plan-id] [--wave W1] [--max-parallel 4]",
      "                                  ekspor brief /swarm terpisah per agen",
      "  watch [plan-id] [--once]        pantau kelas live di terminal (DAG & agen)",
      "  ask <question> [--mode <m>]     tanya Magpie AI lokal (127.0.0.1:3425/v1)",
      "  heartbeat <task> --agent <id>   absen detak jantung agen yang lagi kerja",
      "  lease [list|reap] [--force urn] bangunin agen ketiduran / bersihkan lease basi",
      "  mcp [--allow-write]             nyalakan server stdio JSON-RPC MCP untuk IDE",
      "",
      "4. Pengaturan Kelas & Rapihin Meja (Brain, Sync & Service):",
      "  service [install|uninstall|status|start|stop|print-systemd]",
      "                                  atur autostart Windows / systemd Linux",
      "  registry [list|scan]            daftar atau scan ulang workspace repo di PC",
      "  reindex                         bangun ulang .plan/.brain/taskos.sqlite dari Git",
      "  sleep                           tidur siang: konsolidasi memori episodik Brain",
      "  sync [--target md|taskos|docs|github|orm] [--check]",
      "                                  sinkronkan proyeksi Split-Authority",
      "  reconcile [plan-id] [--target local,taskos] [--json]",
      "                                  audit baca-saja antara authority & proyeksi",
      "  intake --github-issue <path>    ubah JSON GitHub issue jadi draf tugas baru",
      "  verify-workspace [plan-id] [--strict] [--json]",
      "                                  verifikasi lintas-repo (drift, plan, lease, brain)",
      "",
      "Global flags: --json, --plan <id>, --repo <path>, --check, --apply",
      "",
    ].join("\n")
  );
}

export function formatLintText(results: unknown[]): string {
  const lines: string[] = [];
  for (const r of results as Array<Record<string, unknown>>) {
    lines.push(
      `${r.ok ? "PASS" : "FAIL"} ${r.plan_id} ` +
        `(errors=${r.validation_errors}, conflicts=${r.ownership_conflicts}, cycles=${r.cycles})`
    );
  }
  return lines.join("\n");
}