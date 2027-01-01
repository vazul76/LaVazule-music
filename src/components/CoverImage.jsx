import { useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';

/** Gambar sampul dengan fallback ikon musik bila kosong/gagal dimuat. */
export default function CoverImage({ src, alt = '', className = '', iconClassName = 'w-5 h-5' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`bg-gradient-to-br from-[#2a2140] via-[#1b1828] to-app-card flex items-center justify-center ${className}`}
      >
        <Music2 className={`text-app-accent/45 ${iconClassName}`} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
