import { useEffect, useRef, useState } from 'react';

// <img> for a card photo whose primary src is a blob object URL. If the
// object URL fails to load (seen on iOS Safari right after a card is
// re-saved, even though the stored bytes are intact), fall back to a data
// URL read from the item's own photo Blob, which cannot expire or be
// revoked. The fallback is per-element and resets when src changes.
type Props = {
  src: string;
  blob?: Blob;
  className?: string;
  alt: string;
  ariaHidden?: boolean;
  testId?: string;
};

export default function BlobImage({ src, blob, className, alt, ariaHidden, testId }: Props) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const fellBackFor = useRef<string | null>(null);
  useEffect(() => { setCurrentSrc(src); }, [src]);
  return (
    <img
      className={className}
      src={currentSrc}
      alt={alt}
      aria-hidden={ariaHidden}
      data-testid={testId}
      onError={() => {
        if (!blob || fellBackFor.current === src) return;
        fellBackFor.current = src;
        const reader = new FileReader();
        reader.onload = () => { if (typeof reader.result === 'string') setCurrentSrc(reader.result); };
        reader.readAsDataURL(blob);
      }}
    />
  );
}
