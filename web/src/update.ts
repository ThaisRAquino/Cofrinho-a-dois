/**
 * Atualização automática do app instalado: procura versão nova ao abrir, ao voltar para o app
 * e a cada 30 minutos. Quando a versão nova assume, recarrega sozinho, sem atrapalhar quem
 * está preenchendo algo (espera a janela fechar ou o app ir para segundo plano).
 */
export function autoUpdate() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let pending = false;

  const busy = () => !!document.querySelector('.janela') || document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
  const tryReload = () => {
    if (!pending) return;
    if (document.visibilityState === 'hidden' || !busy()) {
      pending = false;
      location.reload();
    } else setTimeout(tryReload, 5000);
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // primeira instalação: nada a recarregar
    pending = true;
    tryReload();
  });

  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
        else tryReload();
      });
      setInterval(check, 30 * 60 * 1000);
    })
    .catch(() => {});
}
