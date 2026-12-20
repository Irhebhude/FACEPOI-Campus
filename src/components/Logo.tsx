interface LogoProps {
  compact?: boolean;
  className?: string;
}

export function FacepoiLogo({ compact = false, className = '' }: LogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}>
      <svg
        width="28"
        height="28"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0 w-7 h-7 sm:w-[30px] sm:h-[30px]"
      >
        <rect width="36" height="36" rx="10" fill="#0A1628" />
        <path
          d="M18 6L29 11.2V16.5C29 22.8 24.2 27.6 18 30C11.8 27.6 7 22.8 7 16.5V11.2L18 6Z"
          stroke="#2563EB"
          strokeWidth="2.2"
          fill="#0F2342"
        />
        <path
          d="M12.5 14.2L18 11.6L23.5 14.2L18 16.8L12.5 14.2Z"
          fill="#FFFFFF"
        />
        <path
          d="M14 19.2C14 19.2 15.8 21.8 18 21.8C20.2 21.8 22 19.2 22 19.2"
          stroke="#60A5FA"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx="18" cy="24.2" r="1.4" fill="#FFFFFF" />
      </svg>
      {!compact && (
        <span className="font-bold tracking-tight text-[13px] sm:text-[17px] text-[#0A1628] dark:text-white leading-none">
          FACEPOI <span className="text-[#2563EB] dark:text-[#60A5FA]">CAMPUS</span>
        </span>
      )}
    </span>
  );
}
