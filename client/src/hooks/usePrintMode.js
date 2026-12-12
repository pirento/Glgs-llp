import { useEffect, useState } from 'react';

// 80 mm thermal layout (toggle) and one-off colour print. Both are body classes the print CSS reads; cleared when the page closes.
export function usePrintMode() {
  const [thermal, setThermal] = useState(false);
  useEffect(() => {
    document.body.classList.toggle('thermal', thermal);
    return () => document.body.classList.remove('thermal', 'colour');
  }, [thermal]);
  return {
    thermal,
    toggleThermal: () => setThermal(t => !t),
    colourPrint: () => {
      document.body.classList.add('colour');
      addEventListener('afterprint', () => document.body.classList.remove('colour'), { once: true });
      print();
    },
  };
}
