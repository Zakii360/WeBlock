(() => {
  'use strict';

  /*__LIB__*/

  const DATA = /*__DATA__*/;

  function keysFor(host) {
    const parts = host.split('.');
    const keys = [];
    for (let i = 0; i < parts.length; i++) {
      keys.push(parts.slice(i).join('.'));
      for (let j = i + 1; j < parts.length; j++) {
        if (parts.length - j <= 2) keys.push(parts.slice(i, j).join('.') + '.*');
      }
    }
    return keys;
  }

  const list = [];
  for (const key of keysFor(location.hostname.toLowerCase())) {
    if (DATA[key]) list.push(...DATA[key]);
  }
  if (list.length) runScriptlets(list);
})();
