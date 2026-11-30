"""Generate Dependabot configuration for each manifest repository."""
import argparse
import json
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="list destinations without writing")
    args = parser.parse_args()
    base = Path(__file__).resolve().parents[2]
    manifest = json.loads((base / "workspace.json").read_text(encoding="utf-8"))
    template = (base / "templates" / "hygiene" / "dependabot.yml").read_text(encoding="utf-8")
    count = 0
    for repo in manifest["repositories"]:
        destination = base / repo["name"] / ".github" / "dependabot.yml"
        if args.dry_run:
            print(f"[DRY-RUN] would write {destination}")
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(template, encoding="utf-8")
        count += 1
    action = "would enable" if args.dry_run else "enabled"
    print(f"{action} dependabot config in {count} repos")


if __name__ == "__main__":
    main()
