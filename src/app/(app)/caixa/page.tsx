import { PageHeader } from "@/components/layout/PageHeader";
import { CaixaClient } from "./CaixaClient";
import {
  getOpenSessionView,
  listClosedSessionsView,
} from "@/server/services/cash.service";

export const dynamic = "force-dynamic";

export default async function CaixaPage() {
  const [open, history] = await Promise.all([
    getOpenSessionView(),
    listClosedSessionsView(30),
  ]);

  return (
    <div>
      <PageHeader
        title="Fechamento de Caixa"
        description="Abra o caixa com o fundo de troco, registre sangrias e suprimentos, e feche o dia conferindo o dinheiro contado com o esperado."
      />
      <CaixaClient open={open} history={history} />
    </div>
  );
}
