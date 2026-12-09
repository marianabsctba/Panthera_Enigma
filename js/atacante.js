// Os ataques de adivinhação, de verdade, num worker próprio.
import { testaPalpiteDoEspiao, testaPalpiteNoBanco, hex } from './protocolo.js';

let parar = false;
onmessage = ({ data: { op, msg } }) => {
  if (op === 'parar') { parar = true; return; }
  parar = false;
  const inicio = performance.now();
  let n = 0;
  for (const palpite of msg.palpites) {
    if (parar) break;
    n++;
    if (op === 'espiao') {
      const { pk, valida } = testaPalpiteDoEspiao(palpite, msg.sal, msg.desafio, msg.mascarada);
      postMessage({ tipo: 'palpite', palpite, valida, amostra: hex(pk.subarray(0, 10)) });
    } else {
      const achou = testaPalpiteNoBanco(palpite, msg.reg);
      const seg = (performance.now() - inicio) / 1000;
      postMessage({ tipo: 'palpite', palpite, achou, n, porSegundo: n / seg });
      if (achou) break;
    }
  }
  postMessage({ tipo: 'fim', n, segundos: (performance.now() - inicio) / 1000 });
};
