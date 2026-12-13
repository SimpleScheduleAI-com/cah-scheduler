import { cn } from "@/lib/utils";

interface AvatarProps {
  firstName: string;
  lastName: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  /** The staff member's role (RN, LVN or LPN, CNA). Sets the colour. */
  role?: string | null;
  /** Agency staff get their own colour, whatever the role. */
  isAgency?: boolean;
}

const sizeClasses = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-12 w-12 text-base",
};

function getInitials(firstName: string, lastName: string): string {
  return `${firstName[0] || ""}${lastName[0] || ""}`.toUpperCase();
}

/**
 * The colour of a circle always means something: agency, RN, LVN (LPN in some
 * data), CNA, or the one neutral colour when the role is not known. The
 * schedule grid legend uses this same function, so the two cannot drift.
 */
export function avatarColorClass(
  role?: string | null,
  isAgency?: boolean,
): string {
  if (isAgency) return "bg-slate-700";
  switch ((role ?? "").trim().toUpperCase()) {
    case "RN":
      return "bg-blue-600";
    case "LVN":
    case "LPN":
      return "bg-teal-700";
    case "CNA":
      return "bg-purple-600";
    default:
      return "bg-stone-500";
  }
}

export function Avatar({
  firstName,
  lastName,
  size = "sm",
  className,
  role,
  isAgency,
}: AvatarProps) {
  const initials = getInitials(firstName, lastName);
  const color = avatarColorClass(role, isAgency);

  return (
    <div
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white shadow-sm",
        sizeClasses[size],
        color,
        className,
      )}
    >
      {initials}
    </div>
  );
}
