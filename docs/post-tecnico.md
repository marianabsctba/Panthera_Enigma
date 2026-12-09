# Sua senha não precisa viajar: um login pós-quântico em que o servidor fica no vácuo

Todo login que você já fez na vida segue o mesmo roteiro romântico: você manda a senha para o servidor, dentro do cadeado do TLS, e confia. O servidor olha, confere com o hash e promete esquecer. Como ex que jura que apagou as fotos.

Só que tem gente gravando esse tráfego hoje para abrir depois. O nome técnico é *harvest now, decrypt later*. O nome popular é "guardar pote de sorvete esperando ter feijão dentro". Quando chegar um computador quântico decente, o algoritmo de Shor abre o ECDH e o RSA que protegem esse TLS, e a sua senha de 2026 aparece lá, em texto claro, dentro de um JSON.

Então eu fiz o **Panthera Enigma**: um login em que a senha nunca sai do aparelho, nem cifrada, e em que a conversa inteira é pós-quântica. E coloquei três atacantes na mesma página para tentar roubar a senha de verdade.

Spoiler: o Grover não salva ninguém aqui. Ele dá ganho quadrático em busca, e contra um Argon2id de 64 MiB isso é uma cócega.

## O elenco

- **Argon2id** (64 MiB, 3 passadas): transforma a senha numa semente. É lento de propósito, porque a lentidão é a única coisa que protege senha depois que o banco vaza.
- **ML-KEM-768** (FIPS 203): o encapsulamento de chaves pós-quântico. Chave pública de 1.184 bytes, cifrado de 1.088.
- **ML-DSA-65** (FIPS 204): assinatura pós-quântica. Chave pública de 1.952 bytes e assinatura de 3.309. Sim, pós-quântico é gordinho.
- **SHAKE256, SHA3-256, HKDF, HMAC e AES-256-GCM**: o elenco de apoio, que não ganha Oscar mas segura o filme.

## Cadastro: o servidor ganha um cadeado, não a chave

```
semente = Argon2id(senha, sal)
w       = HKDF(semente, "w")
(sk,vk) = ML-DSA-65.KeyGen(HKDF(semente, "assinatura"))
```

O servidor guarda `usuário, sal, w, vk`. A `sk` nem é armazenada no cliente: ela é recalculada da senha em todo login. O HKDF garante que `w` não leva de volta à semente, então quem tem `w` não fabrica `sk`. Guarde essa informação, ela vai ser importante no terceiro ato.

## O truque: esconder uma chave pública num mar de chaves públicas

Uma chave pública ML-KEM-768 é `(t, ρ)`. O `t` são 768 coeficientes em **Z₃₃₂₉**, e pela hipótese MLWE, `t` é indistinguível de ruído uniforme. É ruído com diploma.

A cada login, o cliente gera um par ML-KEM novinho e manda a chave pública mascarada:

```
m  = SampleRejeição(SHAKE256(w ‖ desafio ‖ ρ))   // 768 coeficientes em Z_3329
t' = (t + m) mod 3329
```

O servidor, que tem `w`, subtrai `m` e recupera a chave. Um espião que testa um palpite subtrai outra máscara e recebe... 768 números uniformes em Z₃₃₂₉. Ou seja, uma chave pública perfeitamente plausível. Com o palpite errado, com o certo, com o nome do cachorro. Todos parecem válidos.

O espião não está num ataque de dicionário. Está num multiverso em que toda senha é verdade, e nenhuma pode ser conferida.

## O aperto de mão completo

```
1. C → S  usuário
2. S → C  sal, desafio (32 B)
3. C → S  t' ‖ ρ                                   (1.184 B)
4. S → C  cifrado, HMAC(k_srv, transcrição)        (1.120 B)
          onde (cifrado, K) = Encaps(pk) e
          k_srv, k_cli, k_sessão = HKDF(K ‖ w, SHA3-256(transcrição))
5. C → S  AES-GCM(k_cli, Assina(sk, transcrição))  (3.325 B)
6. S → C  AES-GCM(k_sessão, "Que bom te ver de novo")
```

Total: 5.719 bytes por login. Um login clássico com curva elíptica cabe em algumas centenas. É o preço do pós-quântico: a segurança melhora e a mochila fica pesada.

O HMAC do passo 4 é o servidor provando que conhece `w`. Site falso não conhece, o HMAC não fecha e o cliente sai da conversa antes de entregar qualquer coisa útil.

## A parte em que eu quase fiz besteira

Na primeira versão, a assinatura do passo 5 ia em claro. Parece inofensivo, porque assinatura é pública por natureza, certo?

Errado. O espião pega a assinatura, deriva um `vk` de cada palpite (Argon2id → HKDF → KeyGen) e roda `Verify`. A assinatura que bate entrega a senha. Eu tinha construído um oráculo de dicionário offline com selo FIPS 204.

Correção: a assinatura vai cifrada com `k_cli`, que sai de `K`, que só existe para quem tem a `sk` do ML-KEM, que nunca saiu do cliente. Moral da história: em PAKE, **qualquer coisa verificável com um palpite é um vazamento**. Até uma assinatura.

## Os três vilões, ao vivo

A página roda os três ataques de verdade, num Web Worker:

| Vilão | O que tem | O que consegue |
|---|---|---|
| Espião com computador quântico | Os 5.719 bytes | Nada. Todo palpite desmascara numa chave plausível, e conferir exige uma `sk` que foi descartada. |
| Site falso | Seu sorriso e sua boa-fé | Um chute por conversa, online. Errou, o cliente percebeu no passo 4. |
| Invasor com o banco | `w` e `vk` | Fecha os passos 3 e 4, mas não assina o 5. Para entrar, precisa quebrar a senha a ~2 palpites por segundo. `123456` cai no primeiro. `girassol-azul-77` vai ficar lá até a aposentadoria dele. |

O terceiro vilão é o lembrete honesto: **nenhum protocolo de senha impede ataque offline depois que o banco vaza**. O que dá para fazer é cobrar caro por palpite. O resto é com você e o seu gerenciador de senhas.

Bônus: usuário inexistente recebe um sal falso estável (`HMAC(pepper, usuário)`) e um `w` aleatório. A conversa morre igualzinho a uma senha errada, e ninguém usa o login para descobrir quem tem conta.

## Letras miúdas (lidas, de verdade)

- **É experimental.** A ideia vem dos PAKEs baseados em KEM (CAKE e OCAKE), com máscara aditiva em Z_q no lugar da cifra ideal e assinatura derivada da senha, no estilo do método Ω, para virar *augmented*. Esta combinação não tem prova de segurança. Não use para logar no seu banco. Use para aprender por que o seu banco deveria pensar nisso.
- **O sal é público antes do login**, então dá para pré-calcular palpites antes de roubar o banco. O OPAQUE resolve isso com uma OPRF, que ainda não tem versão pós-quântica que caiba no bolso.
- **Anonimato do ML-KEM**: a defesa contra o espião supõe que o cifrado não denuncia qual chave pública foi usada. É estudado, mas não é exigido pelo FIPS 203.
- **Sem X25519.** Em produção seria híbrido, porque confiar só em reticulado em 2026 é como confiar só no airbag.

## Teste você também

Crie uma conta, entre, erre a senha de propósito e solte os três vilões. Tudo roda no navegador, com `connect-src 'none'` na CSP: depois de carregada, a página não fala com ninguém. Nem comigo.

Código aberto, MIT: https://github.com/marianabsctba/Panthera_Enigma

Se você achar um quarto vilão que funciona, me conta. Eu adoro ser corrigida por quem leu as letras miúdas.

#criptografia #posquantico #mlkem #pake #segurancadainformacao #ciberseguranca
