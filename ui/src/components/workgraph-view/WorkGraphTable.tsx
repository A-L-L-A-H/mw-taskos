import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@moonwitness/ui/components/table";
import type { ObservatoryTaskRow } from "../../types";
import {
  TableCellValue,
  WORKGRAPH_COLUMNS,
  type WorkGraphTableRow,
} from "./helpers";

interface Props {
  readonly rows: readonly WorkGraphTableRow[];
  readonly selectedCode: string | undefined;
  readonly taskByCode: ReadonlyMap<string, ObservatoryTaskRow>;
  readonly onSelect: (task: ObservatoryTaskRow) => void;
}

export function WorkGraphTable({ rows, selectedCode, taskByCode, onSelect }: Props) {
  return (
    <div className="obs-workgraph-table" style={{ overflowX: "auto" }}>
      <Table scrollLabel="WorkGraph task table">
        <TableHead>
          <TableRow>
            {WORKGRAPH_COLUMNS.map((col) => (
              <TableHeader key={col.key} style={{ width: col.width }}>
                {col.header}
              </TableHeader>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const selectRow = () => {
              const task = taskByCode.get(row.code);
              if (task) onSelect(task);
            };
            return (
              <TableRow
                key={row.code}
                tabIndex={0}
                onClick={selectRow}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectRow();
                  }
                }}
                style={{ cursor: "pointer" }}
                aria-selected={selectedCode === row.code}
              >
                {WORKGRAPH_COLUMNS.map((col) => (
                  <TableCell key={col.key}>
                    <TableCellValue row={row} column={col.key} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
