// Tab navigation. The active tab also decides what gets printed (see css/print.css).
(function () {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

  function showTab(tab, focus) {
    tabs.forEach(t => {
      const active = t === tab;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !active;
    });
    document.body.classList.toggle('tab-usage', tab.id === 'tabUsage');
    if (tab.id === 'tabUsage') UsageUI.refresh();
    if (focus) tab.focus();
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showTab(tab));
    tab.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      showTab(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  });
})();
