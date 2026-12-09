# Panthera Enigma

Um login em que a sua senha nunca sai do seu aparelho. Nem o servidor fica sabendo. Em vez de mandar a senha, o navegador resolve um enigma que só quem sabe a senha consegue resolver, usando criptografia pós-quântica.

**Powered by Mariana BS**

A página deixa você criar uma conta, entrar e depois tentar roubar a senha de três jeitos: como um espião que gravou a rede, como um invasor que copiou o banco do servidor e como um site falso. Os ataques rodam de verdade.

Tudo roda no navegador. O "servidor" é um Web Worker separado, que só conversa com a página por mensagens. A Content-Security-Policy tem `connect-src 'none'`: depois de carregada, a página não abre conexão nenhuma.

> **Experimental.** O protocolo foi feito para estudo e não passou por auditoria. Não use em produção.

## O protocolo

### Cadastro (uma vez, por canal protegido)

1. O cliente roda `Argon2id(senha, sal)` com 64 MiB e 3 passadas (RFC 9106) e obtém uma semente.
2. Da semente saem, por HKDF-SHA256, o segredo `w` e a semente de uma chave de assinatura **ML-DSA-65** (FIPS 204).
3. O servidor guarda `usuário, sal, w, vk`, em que `vk` é a chave pública ML-DSA. A senha não sai do cliente.

### Login

| # | Direção | Conteúdo |
|---|---|---|
| 1 | cliente → servidor | usuário |
| 2 | servidor → cliente | sal e desafio aleatório de 32 bytes |
| 3 | cliente → servidor | chave pública **ML-KEM-768** (FIPS 203) nova, mascarada por `w` |
| 4 | servidor → cliente | cifrado do KEM e etiqueta HMAC |
| 5 | cliente → servidor | assinatura ML-DSA da transcrição, cifrada com AES-256-GCM |
| 6 | servidor → cliente | mensagem cifrada com a chave da sessão |

**A máscara (passo 3).** A parte `t` da chave pública ML-KEM é decodificada em 768 coeficientes de Z<sub>3329</sub> e cada um recebe, somado módulo q, um coeficiente de uma máscara tirada de `SHAKE256(w, desafio, ρ)` por amostragem com rejeição. Como `t` já é indistinguível de aleatório (MLWE), desmascarar com qualquer palpite dá uma chave de aparência válida. É isso que impede quem grava a rede de testar senhas offline.

**Passo 4.** O servidor desmascara com `w`, encapsula um segredo `K` e deriva as chaves com `HKDF(K ‖ w, transcrição)`, em que a transcrição é `SHA3-256` de tudo o que passou. A etiqueta `HMAC(k_servidor, transcrição)` prova ao cliente que o servidor conhecia `w`. Um site falso que não tem `w` é pego aqui, e o cliente para.

**Passo 5.** O cliente refaz a chave de assinatura a partir da senha e assina a transcrição. A assinatura vai cifrada porque, em claro, quem gravou a rede poderia testar palpites contra ela, derivando `vk` de cada palpite.

**Passo 6.** O servidor confere a assinatura com `vk`. Quem roubou o banco tem `w` e consegue fechar os passos 3 e 4, mas não assina: ainda precisa quebrar a senha.

Usuário inexistente recebe um sal falso estável (`HMAC(pepper, usuário)`) e a conversa falha exatamente como numa senha errada.

### O que cada atacante consegue

| Atacante | Resultado |
|---|---|
| Espião que gravou a rede, mesmo com computador quântico | Nenhum teste offline de senha: todo palpite desmascara numa chave plausível, e conferir exigiria a chave privada ML-KEM. |
| Site falso, sem o banco | Um palpite por conversa, online. Se errar, o cliente percebe no passo 4. |
| Invasor com cópia do banco | Não entra com o que roubou (falta a assinatura). Pode adivinhar senhas offline, pagando um Argon2id de 64 MiB por palpite. |

### Limites conhecidos

- O desenho segue a linha dos PAKEs baseados em KEM (CAKE e OCAKE, de Beguinet, Chevalier, Pointcheval, Ricosset e Rossi), com uma máscara aditiva em Z<sub>q</sub> no lugar da cifra ideal, e a parte "aumentada" usa uma assinatura derivada da senha, no estilo do método Ω. Não há prova de segurança para esta combinação.
- O sal é entregue antes do login, então quem pretende roubar o banco pode preparar palpites com antecedência. O OPAQUE evita isso com uma OPRF, que ainda não tem versão pós-quântica prática.
- A segurança contra o espião depende do ML-KEM ser anônimo (o cifrado não denunciar a chave pública usada), propriedade estudada mas não exigida pelo FIPS 203.
- Não há componente clássico (X25519). Um protocolo de produção seria híbrido.

## Desenvolvimento

Site estático. As bibliotecas ficam empacotadas em `js/vendor/noble.js`, já incluído no repositório.

```sh
npm install                     # só para regenerar o pacote ou rodar os testes
node ferramentas/testar.js      # testes do protocolo
node ferramentas/servir.js      # http://localhost:8643
node ferramentas/montar-vendor.js  # regenera js/vendor/noble.js
```

### Arquivos

- `js/protocolo.js`: o protocolo inteiro (cliente, servidor e os ataques).
- `js/servidor.js`, `js/cliente.js`, `js/atacante.js`: os workers, um por "máquina".
- `js/app.js`: a tela.
- `dados/palpites.js`: as senhas que o invasor tenta.

## Créditos

- Criptografia: [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum), [noble-hashes](https://github.com/paulmillr/noble-hashes) e [noble-ciphers](https://github.com/paulmillr/noble-ciphers), de Paul Miller (licença MIT).
- Fonte da assinatura: Mr De Haviland (SIL Open Font License, em `fontes/OFL-MrDeHaviland.txt`).

## Licença

MIT. Feito por Mariana BS.
