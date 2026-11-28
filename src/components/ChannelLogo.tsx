"use client";

import type { ChannelId } from "@/lib/channel-settings";

export function ChannelLogo({
  channelId,
  size = 18,
  className = "",
}: {
  channelId: ChannelId;
  size?: number;
  className?: string;
}) {
  if (channelId === "gofood") {
    // GoFood: Merah (#EE2737) dengan ikon sendok & garpu putih khas GoFood
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-label="GoFood"
      >
        <rect width="32" height="32" rx="8" fill="#EE2737" />
        {/* Fork */}
        <path
          d="M11 7.5V13.5C11 14.88 12.12 16 13.5 16V24.5"
          stroke="#FFFFFF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.5 7.5V12.5M16 7.5V13.5C16 14.88 14.88 16 13.5 16"
          stroke="#FFFFFF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Spoon */}
        <ellipse cx="20.5" cy="11" rx="2.3" ry="3.4" fill="#FFFFFF" />
        <path
          d="M20.5 14.2V24.5"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (channelId === "grabfood") {
    // GrabFood: Hijau resmi Grab (#00B14F) dengan ikon garpu & pisau putih
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-label="GrabFood"
      >
        <rect width="32" height="32" rx="8" fill="#00B14F" />
        {/* Circle accent like GrabFood badge */}
        <circle cx="16" cy="16" r="10.5" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.35" />
        {/* Fork */}
        <path
          d="M11.5 8.5V13.5C11.5 14.6 12.4 15.5 13.5 15.5V23.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.5 8.5V12.5M15.5 8.5V13.5C15.5 14.6 14.6 15.5 13.5 15.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Knife */}
        <path
          d="M20 8.5C21.5 9.8 21.8 13.2 20 15.2V23.5"
          stroke="#FFFFFF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (channelId === "shopeefood") {
    // ShopeeFood: Oranye resmi Shopee (#EE4D2D) dengan tas belanja & sendok garpu putih
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-label="ShopeeFood"
      >
        <rect width="32" height="32" rx="8" fill="#EE4D2D" />
        {/* Shopping bag handle */}
        <path
          d="M12.5 10.5C12.5 8.57 14.07 7 16 7C17.93 7 19.5 8.57 19.5 10.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
        />
        {/* Bag outline */}
        <rect
          x="8.5"
          y="10.5"
          width="15"
          height="14"
          rx="2.5"
          fill="#FFFFFF"
        />
        {/* Fork & Spoon inside bag */}
        <path
          d="M13.5 13.5V16.8C13.5 17.5 14 18 14.7 18V21.5M15.9 13.5V16.8C15.9 17.5 15.4 18 14.7 18"
          stroke="#EE4D2D"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <ellipse cx="18.7" cy="15.3" rx="1.4" ry="2" fill="#EE4D2D" />
        <path
          d="M18.7 17.2V21.5"
          stroke="#EE4D2D"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Offline / Dine In: Biru/Slate bersih dengan ikon toko/makan di tempat
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-label="Dine In"
    >
      <rect width="32" height="32" rx="8" fill="#2563EB" />
      <path
        d="M8.5 19.5H23.5"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M10 19.5C10 15.63 12.69 12.5 16 12.5C19.31 12.5 22 15.63 22 19.5"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="16" cy="10.5" r="1.5" fill="#FFFFFF" />
      <path
        d="M10.5 22.5H21.5"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
