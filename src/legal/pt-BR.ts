import type { LegalContent } from './types';

const pt: LegalContent = {
  updatedLabel: 'Atualizado em',
  tocLabel: 'Sumário',
  privacy: {
    title: 'Política de Privacidade',
    intro:
      'Esta política explica quais dados {entity} ("nós") trata no site {site}, para quê, com que base legal e como você pode controlar seus dados. Seguimos o Regulamento Geral de Proteção de Dados da UE (GDPR) e a LGPD, e coletamos apenas o necessário para o serviço funcionar.',
    sections: [
      { h: 'Quem é responsável pelos dados', p: ['O controlador dos dados é {entity}. Para qualquer dúvida sobre dados, escreva para o {support}.'] },
      {
        h: 'Quais dados tratamos',
        list: [
          'Conta: e-mail usado para entrar por link de uso único, nick e data de cadastro.',
          "Dados de jogo: seus palpites de Pick'Em, respostas às perguntas bônus, pontos, posições nos rankings e tempo de assinatura.",
          'Dados de saque: Steam ID e dados para saque (o banco guarda um hash para checar unicidade; o endereço completo só é visto por você e pelo administrador ao analisar o pedido), histórico de créditos e pedidos.',
          'Os dados de pagamento são tratados pelo provedor de pagamento; nunca recebemos nem guardamos números de cartão.',
          'Registro de acessos: horário, endereço IP, navegador e dispositivo de cada login na conta, para que você e o administrador percebam um acesso de terceiros.',
          'Pedidos de suporte: suas mensagens e nossas respostas. Se você escrever sem entrar na conta, também o e-mail para resposta e o endereço IP, usado para limitar spam.',
          'Dados técnicos: logs do servidor, informações do navegador e do dispositivo, sessão de login.',
          'Análise e publicidade — só com seu consentimento: estatísticas anônimas de visitas (Google Analytics 4) e medição de conversões de anúncios (Google Ads).',
        ],
      },
      {
        h: 'Para quê e com que base legal',
        list: [
          'Funcionamento da conta, palpites, rankings, assinatura, saques e suporte — execução de contrato (Termos de Uso).',
          'Proteção contra multicontas, acessos de terceiros, fraude e abusos — nosso interesse legítimo.',
          'Registros contábeis e fiscais dos saques — cumprimento de obrigação legal.',
          'Análise de visitas e medição de anúncios — seu consentimento, que pode ser retirado a qualquer momento.',
        ],
      },
      {
        h: 'Cookies e armazenamento local',
        p: [
          'Necessários: sessão de login, idioma escolhido, sua escolha sobre cookies, configurações da interface, o rascunho da chave e a identificação da sua conversa com o suporte. O site não funciona sem eles, por isso não exigem consentimento.',
          'Os cookies de análise e publicidade do Google só são usados depois de você clicar em "Aceitar todos". Usamos o Google Consent Mode v2: até o consentimento, ad_storage, analytics_storage, ad_user_data e ad_personalization ficam negados. Quando a análise está ativada, você pode mudar a escolha pelo link "Configurações de cookies" no rodapé de qualquer página.',
        ],
      },
      {
        h: 'Com quem compartilhamos dados',
        list: [
          'Banco de dados e login (Supabase) — para guardar a conta, os dados de jogo, os pedidos de suporte e o registro de acessos, e para enviar o link de login.',
          'Hospedagem das páginas (GitHub Pages) — recebe seu endereço IP e informações do navegador quando você abre o site.',
          'Fontes (Google Fonts) — carregadas dos servidores do Google em todas as páginas, por isso o Google recebe seu endereço IP e informações do navegador. Isso não depende do consentimento para análise.',
          'Serviço de e-mail (Resend) — envia os e-mails do suporte: seu e-mail e o texto da conversa.',
          'Provedor de pagamento — para cobrar a assinatura.',
          'Google (Analytics, Ads) — só com seu consentimento.',
          'Autoridades públicas — só quando a lei exigir.',
        ],
        p: ['Seu nick, pontos, rank e posição nos rankings ficam visíveis para todos os visitantes. Não vendemos dados pessoais. Quando dados são transferidos para fora do EEE, usamos as Cláusulas Contratuais Padrão da UE ou outros mecanismos legais.'],
      },
      {
        h: 'Por quanto tempo guardamos os dados',
        p: [
          'Dados da conta e de jogo — enquanto a conta estiver ativa e por até 12 meses após a exclusão, para resolver disputas. Registro de acessos — 180 dias. Pedidos de suporte — enquanto forem necessários para responder e resolver disputas, ou até você pedir a exclusão; o endereço IP de um pedido feito sem login — 7 dias. Registros de créditos e saques — pelo prazo exigido pela legislação fiscal e contábil. Dados de análise — conforme as configurações do Google, no máximo 14 meses.',
        ],
      },
      {
        h: 'Seus direitos',
        list: [
          'Acessar seus dados e obter uma cópia (portabilidade).',
          'Corrigir dados incorretos.',
          'Excluir a conta e os dados a pedido. Mantemos apenas os registros exigidos por lei, como os de saques.',
          'Restringir o tratamento ou se opor a ele.',
          'Retirar o consentimento para análise e publicidade — isso não afeta o tratamento feito antes.',
          'Apresentar reclamação à autoridade de proteção de dados do seu país (no Brasil, a ANPD).',
        ],
        p: ['Para exercer seus direitos, escreva para o {support}. Respondemos em até 30 dias.'],
      },
      {
        h: 'Segurança',
        p: [
          'O acesso aos dados é restrito no nível do banco (políticas por linha), operações com dinheiro rodam só no servidor e o login usa links de uso único, sem senhas. Nenhum sistema é totalmente seguro, mas trabalhamos para reduzir os riscos.',
        ],
      },
      { h: 'Restrição de idade', p: ['Jogar valendo prêmios e sacar só é permitido para maiores de 18 anos. Não coletamos dados de crianças de propósito.'] },
      { h: 'Alterações desta política', p: ['Podemos atualizar esta política. A data no topo indica a versão atual; avisaremos sobre mudanças importantes no site ou por e-mail.'] },
    ],
  },
  terms: {
    title: 'Termos de Uso',
    intro:
      "Estes termos regem o uso do site {site}, operado por {entity}. Ao se cadastrar ou participar do Pick'Em, você os aceita. Se não concordar, por favor não use o serviço.",
    sections: [
      {
        h: 'Projeto independente',
        p: [
          "O CS2 Pick'Em Club é um projeto independente de fãs. Ele não é afiliado nem endossado pela Valve Corporation e não é uma plataforma oficial de Counter-Strike 2 ou dos torneios PGL / Major. Counter-Strike, Counter-Strike 2 e marcas relacionadas pertencem à Valve Corporation; nomes e logos de times e torneios pertencem aos seus donos e são usados apenas para identificação.",
        ],
      },
      {
        h: 'Quem pode participar',
        list: [
          'Você tem 18 anos ou mais, e concursos de palpites com prêmios são permitidos no seu país.',
          'Uma pessoa — uma conta e um Steam ID. Multicontas são bloqueadas e os créditos delas são cancelados.',
          'Você informa dados verdadeiros e é responsável por manter seguro o acesso ao seu e-mail.',
        ],
      },
      {
        h: "Como o Pick'Em funciona",
        list: [
          'Cada etapa do torneio tem um prazo (lock). Até ele, dá para mudar o palpite; depois, o palpite fica travado. A única exceção é o “Seguro de palpite”.',
          'O “Seguro de palpite” do plano Pro muda um palpite salvo depois do prazo, mas só enquanto a partida não começou. Se o site não mostrar o horário de início da partida, o seguro não fica disponível. A quantidade de seguros por temporada está na descrição do plano.',
          'Pontos e erros são contados pelas regras publicadas na página "Como Jogar" e na página do torneio. Depois do primeiro prazo, as regras de premiação do torneio não mudam.',
          'Os resultados das partidas são lançados pela administração com base nos resultados oficiais. Depois da apuração do torneio, os resultados são finais, salvo erro técnico evidente.',
          "O Pick'Em é um concurso de precisão de palpites, não apostas: não há odds, e só o seu conhecimento do jogo influencia o resultado.",
        ],
      },
      {
        h: 'Assinatura do Clube',
        list: [
          'O preço e o período da assinatura aparecem na página Assinatura do Clube e no pagamento (o preço pode aparecer na moeda local).',
          'Ao pagar com cartão, Apple Pay, Google Pay ou PayPal, a assinatura é renovada automaticamente: no início de cada novo período, o preço do plano é cobrado no mesmo método de pagamento até você cancelar. A data do próximo período aparece no seu perfil.',
          'Pagamentos com cripto, transferência e outros métodos avulsos não são renovados automaticamente — o próximo período é pago manualmente.',
          'Você pode cancelar a qualquer momento na página Assinatura do Clube (link “Gerenciar assinatura” no perfil): as cobranças automáticas param, e você continua jogando por prêmios até o fim do período pago. O tempo de assinatura zera assim que você cancela e, com ele, acabam o bônus de pontos, o “Escudo de 1 Erro” e o acesso aos torneios VIP.',
          'Se, em vez de cancelar, você só desligar a renovação automática no perfil, o tempo de assinatura fica até o fim do período pago e não é interrompido se você renovar a tempo.',
          'Reembolsos seguem a lei de defesa do consumidor do seu país e as regras do provedor de pagamento.',
        ],
      },
      {
        h: 'Prêmios, rankings e saques',
        list: [
          'Concorre aos prêmios do torneio quem tem a assinatura ativa no primeiro prazo dele. Uma assinatura feita depois vale a partir do próximo torneio.',
          'O fundo de prêmios do torneio é a parte das contribuições indicada na página do torneio mais o valor acumulado de torneios anteriores. Ele é dividido por faixas de erros, e os jogadores da mesma faixa dividem o valor em partes iguais. As regras de divisão e acúmulo aparecem na página do torneio.',
          'O fundo da temporada é dividido entre os melhores jogadores da temporada conforme a tabela de cotas publicada. Jogadores com os mesmos pontos e o mesmo número de acertos dividem em partes iguais o dinheiro das posições que ocupam juntos. A cota de uma posição que ninguém ocupou não é paga.',
          'A Copa $10.000 é um fundo trimestral bancado pela plataforma. Não há sorteio: ele é dividido, pelas cotas indicadas na página da Copa, entre jogadores com a assinatura ativa no último dia do trimestre e com pelo menos um torneio desse trimestre com 0 ou 1 erro. A assinatura também precisa estar ativa no primeiro prazo desse torneio. A página da Copa informa o que acontece com o fundo se não houver candidatos.',
          'Todos os créditos são feitos pelo servidor. O saque é feito por pedido, com a assinatura ativa e após verificação da conta (Steam, dados de saque, ausência de multicontas); o valor mínimo aparece na página de saques. Se a assinatura terminou, o saldo fica guardado e pode ser sacado depois que você a renovar.',
          'Você é responsável pelos impostos sobre prêmios, quando a lei do seu país exigir.',
        ],
      },
      {
        h: 'Jogo limpo',
        p: [
          'São proibidos multicontas, automação, exploração de falhas, conluio e tentativas de influenciar resultados. Em caso de violação, podemos cancelar créditos, bloquear saques e encerrar a conta.',
        ],
      },
      {
        h: 'Limitação de responsabilidade',
        p: [
          'O serviço é fornecido "no estado em que se encontra". Não respondemos por adiamento, cancelamento ou alteração de resultados pelos organizadores dos torneios, nem por falhas de serviços de terceiros (hospedagem, pagamentos, e-mail). Nossa responsabilidade se limita ao valor pago pela assinatura nos últimos 12 meses, salvo disposição legal em contrário.',
        ],
      },
      { h: 'Encerramento do acesso', p: ['Você pode excluir sua conta escrevendo para o {support}. O saldo restante é pago pelas regras normais de saque (assinatura ativa e verificação da conta), se a conta não tiver violado estes termos; por isso, peça o saque antes de excluir a conta.'] },
      { h: 'Alterações dos termos', p: ['Podemos atualizar estes termos. A data no topo indica a versão atual; ao continuar usando o serviço após as mudanças, você as aceita.'] },
      { h: 'Contato', p: ['Dúvidas sobre os termos, prêmios e saques — escreva para o {support}.'] },
    ],
  },
};
export default pt;
