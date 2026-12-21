import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { requireActiveSingleEmpresa } from "@/lib/empresa";
import { encryptSecret } from "@/lib/vault";
import { hasModulePermission } from "@/lib/authz";
import { stripBearerPrefix } from "@/lib/saipos-sync";

export async function PATCH(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.role !== "ADMINISTRADOR" && session.user.role !== "GESTOR") {
    return NextResponse.json({ error: "Sem permissão para alterar esta configuração." }, { status: 403 });
  }
  if (!(await hasModulePermission(session.user.id, "configuracoes", "canEdit"))) {
    return NextResponse.json(
      { error: "Seu perfil de permissão não permite alterar as configurações da Saipos." },
      { status: 403 }
    );
  }

  const empresa = await requireActiveSingleEmpresa();
  if (!empresa) {
    return NextResponse.json(
      { error: "Selecione uma loja específica (não é possível configurar no modo Grupo Nord)." },
      { status: 400 }
    );
  }

  const body = await req.json();
  // Alguns paineis da Saipos exibem o token já com o prefixo HTTP "Bearer "
  // na frente (destinado ao header Authorization) — se colado e salvo assim,
  // a sincronização duplicaria esse prefixo ao montar o header (ver
  // `stripBearerPrefix` em src/lib/saipos-sync.ts). Removido aqui para nunca
  // mais gravar o prefixo, qualquer que seja a forma como o usuário colou.
  const apiToken = typeof body.apiToken === "string" ? stripBearerPrefix(body.apiToken.trim()) : "";
  const lojaId = typeof body.lojaId === "string" ? body.lojaId.trim() : "";
  const syncEnabled = Boolean(body.syncEnabled);

  if (syncEnabled && !apiToken && !empresa.saiposApiToken) {
    return NextResponse.json({ error: "Informe o token da API da Saipos para ativar a sincronização." }, { status: 400 });
  }

  await prisma.empresa.update({
    where: { id: empresa.id },
    data: {
      ...(apiToken ? { saiposApiToken: encryptSecret(apiToken) } : {}),
      saiposLojaId: lojaId || null,
      saiposSyncEnabled: syncEnabled,
    },
  });

  return NextResponse.json({ ok: true });
}
