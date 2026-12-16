import { useState } from 'react';

interface BrandLogoProps {
  logoUrl?: string | null;
  businessName?: string;
  size?: number;
}

/**
 * Resolves tenant custom logo URL -> /rushiraj-logo.png (if user saved it in public/)
 * -> fallback /rushiraj-logo-placeholder.svg bell emblem.
 */
export function BrandLogo({ logoUrl, businessName = 'RushiRaj Multiservices', size = 40 }: BrandLogoProps) {
  const [stage, setStage] = useState<'custom' | 'localPng' | 'placeholder'>(
    logoUrl ? 'custom' : 'localPng'
  );

  const src =
    stage === 'custom' && logoUrl
      ? logoUrl
      : stage === 'localPng'
        ? '/rushiraj-logo.png'
        : '/rushiraj-logo-placeholder.svg';

  const handleError = () => {
    if (stage === 'custom') setStage('localPng');
    else if (stage === 'localPng') setStage('placeholder');
  };

  return (
    <img
      src={src}
      alt={`${businessName} Logo`}
      width={size}
      height={size}
      onError={handleError}
      className="brand-logo-img"
      style={{ width: size, height: size, objectFit: 'contain', borderRadius: 10 }}
    />
  );
}
