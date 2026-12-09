import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { useProofChain } from "../proof-chain-helpers";
import { ProofChainFilters } from "../panels/ProofChainFilters";
import { ProofChainTable } from "../panels/ProofChainNode";
import { ProofChainDetails } from "../panels/ProofChainDetail";
import type { ObservatoryPlanSnapshot, ProofRow } from "../../types";
import { useT } from "../../i18n";
import "../../styles/proof-chain.css";

interface Props {
  readonly proofs: readonly ProofRow[];
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly selectedPlan: string | undefined;
}

export function ProofChainView({ proofs, plans, selectedPlan }: Props) {
  const t = useT();
  const chain = useProofChain(proofs, plans, selectedPlan);
  const { data, error, rows } = chain;

  return (
    <div className="obs-proof-chain" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={t("proofChain.title", { count: rows.length })}
        description={t("proofs.chain.description")}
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
        {error && <ErrorState title={t("proofChain.error")} description={error} />}
        <ProofChainTable rows={rows} freshProofKeys={chain.freshProofKeys} />
      </Panel>
      {data && (
        <Panel
          title={t("proofChain.envelopeTitle")}
          description={t("proofs.chain.sensitive")}
          surface="default"
          frame="line"
        >
          <ProofChainDetails data={data} />
        </Panel>
      )}
    </div>
  );
}
