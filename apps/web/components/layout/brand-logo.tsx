import Image from "next/image";

interface BrandLogoProps {
  priority?: boolean;
}

/**
 * Shared EKASAAR brand mark and wordmark used in the site header and footer.
 */
export function BrandLogo({ priority = false }: BrandLogoProps) {
  return (
    <>
      <Image
        src="/logo.png"
        alt="EKASAAR"
        width={36}
        height={36}
        priority={priority}
        className="h-9 w-9 shrink-0 rounded-xl object-contain shadow-xs"
      />
      <div className="flex flex-col">
        <span className="text-base font-bold tracking-tight text-foreground">
          EKA<span className="text-primary">SAAR</span>
        </span>
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Document &amp; AI Suite
        </span>
      </div>
    </>
  );
}
