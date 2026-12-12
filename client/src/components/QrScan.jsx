// Camera QR scan (stock labels carry the HUID). Uses the browser's BarcodeDetector; where that is missing,
// says so and the HUID is typed instead. Stops the camera when closed.
import { useEffect, useRef, useState } from 'react';

export const canScan = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

export default function QrScan({ onResult, onClose }) {
  const video = useRef(null);
  const [err, setErr] = useState(canScan() ? '' : 'Is browser mein camera se scan nahi chalta (Chrome / Android mein chalta hai). HUID type kar do.');
  useEffect(() => {
    if (!canScan()) return;
    let stream,
      stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        video.current.srcObject = stream;
        await video.current.play();
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        while (!stop) {
          const codes = await det.detect(video.current).catch(() => []);
          if (codes[0]?.rawValue) {
            onResult(codes[0].rawValue.trim());
            return;
          }
          await new Promise(r => setTimeout(r, 250));
        }
      } catch {
        setErr('Camera nahi khula. Browser ko camera ki anumati do, ya HUID type karo.');
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach(t => t.stop());
    };
  }, [onResult]);
  return (
    <div className="card noprint">
      <h2>QR scan karo</h2>
      {err ? <p className="err">{err}</p> : <video ref={video} className="qr-video" muted playsInline />}
      <p>
        <button type="button" className="btn" onClick={onClose}>
          Band karo
        </button>
      </p>
    </div>
  );
}
