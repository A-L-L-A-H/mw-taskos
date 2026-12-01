import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { useProofChain } from "../proof-chain-helpers";
import { ProofChainFilters } from "../panels/ProofChainFilters";
import { ProofChainTable } from "../panels/ProofChainNode";
import { ProofChainDetails } from "../panels/ProofChainDetail";
import type { ObservatoryPlanSnapshot, ProofRow } from "../../types";
import "../../styles/proof-chain.css";

interface Props {
  readonly proofs: readonly ProofRow[];
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly selectedPlan: string | undefined;
}

export function ProofChainView({ proofs, plans, selectedPlan }: Props) {
  const chain = useProofChain(proofs, plans, selectedPlan);
  const { data, error, rows } = chain;

  return (
    <div className="obs-proof-chain" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={`Rantai Stempel Bintang 100 (${rows.length} tampil)`}
        description="Detail bukti DAG-Merkle baca-saja dari /api/proofs. Pilih buku gambar untuk cek segel sah."
        surface="default"
        frame="scuffed"
      >
        <ProofChainFilters
          planFilter={chain.planFilter}
          taskFilter={chain.taskFilter}
          planIds={chain.planIds}
          taskCodes={chain.taskCodes}
          hasData={data !== null}
          valid={data?.verification.valid ?? false}
          filtered={data?.counts.filtered ?? 0}
          total={data?.counts.total ?? 0}
          onPlanChange={chain.setPlanFilter}
          onTaskChange={chain.setTaskFilter}
        />
        {error && <ErrorState title="Gagal buka detail stempel" description={error} />}
        <ProofChainTable rows={rows} freshProofKeys={chain.freshProofKeys} />
      </Panel>
      {data && (
        <Panel
          title="Isi Amplop Stempel"
          description="Cuma field resmi yang boleh tampil. Data sensitif sudah disaring server sebelum sampai ke sini."
          surface="default"
          frame="line"
        >
          <ProofChainDetails data={data} />
        </Panel>
      )}
    </div>
  );
}
