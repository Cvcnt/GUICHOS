# Controle de Guinchos — como instalar e usar

## Instalar

**Opção A — instalador (recomendado):** execute `Controle-de-Guinchos-Setup-1.0.0.exe`.
Cria atalho na Área de Trabalho e no Menu Iniciar.

**Opção B — sem instalar:** descompacte `Controle-de-Guinchos-1.0.0-win-x64.zip` numa pasta
(ex.: `C:\Controle de Guinchos`) e abra `Controle de Guinchos.exe`.

Na primeira vez o Windows pode mostrar "O Windows protegeu o computador" (o app não tem certificado
digital pago). Clique em **Mais informações → Executar assim mesmo**.

## Onde ficam os dados

Por padrão em `Documentos\Controle de Guinchos\atendimentos.json`.
Tudo é salvo automaticamente a cada alteração. Uma cópia por dia vai para a subpasta `backups` (guarda 30 dias).
Menu **Arquivo → Fazer backup agora** cria uma cópia na hora.

## Usar em vários computadores

1. No computador principal: **Arquivo → Escolher pasta de dados…** e escolha uma pasta compartilhada
   (pasta da rede, OneDrive ou Google Drive para computador). Escolha **Copiar meus dados para lá**.
2. Nos outros computadores: instale o app e escolha **a mesma pasta**.
3. Alterações feitas num computador aparecem nos outros em poucos segundos. Se duas pessoas editarem
   o mesmo atendimento, o app avisa e pergunta o que fazer.

O primeiro computador a usar a pasta vira **administrador**. No menu **Usuários** o administrador
pode mudar o nome de cada pessoa e o papel: *Leitor* (só vê), *Colaborador* (registra e edita) ou
*Administrador* (também apaga definitivamente).

> Com OneDrive/Google Drive, evite que dois computadores salvem no mesmíssimo segundo enquanto
> um deles está sem internet — a sincronização desses serviços pode criar uma cópia "conflitante" do arquivo.
> Numa pasta da rede local isso não acontece.

## Restaurar um backup

Feche o app em todos os computadores, copie o arquivo desejado de `backups` para a pasta de dados
e renomeie para `atendimentos.json`.

## Importar o histórico do app antigo

No app antigo, use "Exportar para Excel" (CSV). Aqui, clique em **Importar CSV antigo**.
O app mostra quantos serão importados, quantos já existem e quais linhas têm problema, antes de gravar.
