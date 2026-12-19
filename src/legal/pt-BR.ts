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
          'Dados técnicos: logs do servidor, informações do navegador e do dispositivo, sessão de login.',
          'Análise e publicidade — só com seu consentimento: estatísticas anônimas de visitas (Google Analytics 4) e medição de conversões de anúncios (Google Ads).',
        ],
      },
      {
        h: 'Para quê e com que base legal',
        list: [
          'Funcionamento da conta, palpites, rankings, assinatura e saques — execução de contrato (Termos de Uso).',
          'Proteção contra multicontas, fraude e abusos — nosso interesse legítimo.',
          'Registros contábeis e fiscais dos saques — cumprimento de obrigação legal.',
          'Análise de visitas e medição de anúncios — seu consentimento, que pode ser retirado a qualquer momento.',
        ],
      },
      {
        h: 'Cookies e armazenamento local',
        p: [
          'Necessários: sessão de login, idioma escolhido, sua escolha sobre cookies e configurações da interface. O site não funciona sem eles, por isso não exigem consentimento.',
          'Os cookies de análise e publicidade do Google só são usados depois de você clicar em "Aceitar todos". Usamos o Google Consent Mode v2: até o consentimento, ad_storage, analytics_storage, ad_user_data e ad_personalization ficam negados. Você pode mudar a escolha pelo link "Configurações de cookies" no rodapé de qualquer página.',
        ],
      },
      {
        h: 'Com quem compartilhamos dados',
        list: [
          'Hospedagem e banco de dados (Supabase) — para guardar a conta e os dados de jogo.',
          'Provedor de pagamento — para cobrar a assinatura.',
          'Google (Analytics, Ads) — só com seu consentimento.',
          'Autoridades públicas — só quando a lei exigir.',
        ],
        p: ['Não vendemos dados pessoais. Quando dados são transferidos para fora do EEE, usamos as Cláusulas Contratuais Padrão da UE ou outros mecanismos legais.'],
      },
      {
        h: 'Por quanto tempo guardamos os dados',
        p: [
          'Dados da conta e de jogo — enquanto a conta estiver ativa e por até 12 meses após a exclusão, para resolver disputas. Registros de créditos e saques — pelo prazo exigido pela legislação fiscal e contábil. Dados de análise — conforme as configurações do Google, no máximo 14 meses.',
        ],
      },
      {
        h: 'Seus direitos',
        list: [
          'Acessar seus dados e obter uma cópia (portabilidade).',
          'Corrigir dados incorretos.',
          'Excluir dados quando não houver base legal para mantê-los.',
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
          'Cada etapa do torneio tem um prazo (lock). Até ele, dá para mudar o palpite; depois, o palpite fica travado.',
          'Pontos e erros são contados pelas regras publicadas na página "Como Jogar" e na página do torneio no início da etapa.',
          'Os resultados das partidas são lançados pela administração com base nos resultados oficiais. Depois da apuração do torneio, os resultados são finais, salvo erro técnico evidente.',
          "O Pick'Em é um concurso de precisão de palpites, não apostas: não há odds, e só o seu conhecimento do jogo influencia o resultado.",
        ],
      },
      {
        h: 'Assinatura do Clube',
        list: [
          'O preço e o período da assinatura aparecem na página Assinatura do Clube e no pagamento (hoje, $19,99 por mês; o preço pode aparecer na moeda local).',
          'Ao pagar com cartão, Apple Pay, Google Pay ou PayPal, a assinatura é renovada automaticamente: no início de cada novo período, o preço do plano é cobrado no mesmo método de pagamento até você cancelar. A data do próximo período aparece no seu perfil.',
          'Pagamentos com cripto, transferência e outros métodos avulsos não são renovados automaticamente — o próximo período é pago manualmente.',
          'Você pode cancelar a qualquer momento na página Assinatura do Clube (link “Gerenciar assinatura” no perfil): as cobranças automáticas param, o acesso continua até o fim do período pago, e depois o tempo de assinatura zera.',
          'Reembolsos seguem a lei de defesa do consumidor do seu país e as regras do provedor de pagamento.',
        ],
      },
      {
        h: 'Prêmios, rankings e saques',
        list: [
          '90% do pote de cada torneio é dividido entre os jogadores com assinatura por faixas de erros; as regras de divisão e acúmulo aparecem na página do torneio.',
          'O fundo da temporada é dividido entre os melhores jogadores da temporada conforme a tabela de cotas publicada.',
          'A Copa $10.000 é bancada pela plataforma e sorteada a cada trimestre entre jogadores VIP que fecharam pelo menos um torneio com 0 ou 1 erro. Se não houver candidatos, o fundo passa para o próximo trimestre.',
          'Todos os créditos são feitos pelo servidor. O saque é feito por pedido, após verificação da conta (Steam, dados de saque, ausência de multicontas); o valor mínimo aparece na página de saques.',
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
      { h: 'Encerramento do acesso', p: ['Você pode excluir sua conta escrevendo para o {support}. O saldo restante é pago pelas regras normais de saque, se a conta não tiver violado estes termos.'] },
      { h: 'Alterações dos termos', p: ['Podemos atualizar estes termos. A data no topo indica a versão atual; ao continuar usando o serviço após as mudanças, você as aceita.'] },
      { h: 'Contato', p: ['Dúvidas sobre os termos, prêmios e saques — escreva para o {support}.'] },
    ],
  },
};
export default pt;
