import { useEffect, useState } from 'react';

// 80 mm thermal layout (toggle) and one-off colour print. Both are body classes the print CSS reads; cleared when the page closes.
// Thermal also sets the paper to 80 mm wide (the browser's print dialog then needs no A4 → 80 mm change).
export function usePrintMode() {
  const [thermal, setThermal] = useState(false);
  useEffect(() => {
    document.body.classList.toggle('thermal', thermal);
    const page = thermal ? Object.assign(document.createElement('style'), { textContent: '@page { size: 80mm auto; margin: 0 }' }) : null;
    if (page) document.head.append(page);
    return () => {
      page?.remove();
      document.body.classList.remove('thermal', 'colour');
    };
  }, [thermal]);
  return {
    thermal,
    setThermal,
    toggleThermal: () => setThermal(t => !t),
    colourPrint: () => {
      document.body.classList.add('colour');
      addEventListener('afterprint', () => document.body.classList.remove('colour'), { once: true });
      print();
    },
  };
}
