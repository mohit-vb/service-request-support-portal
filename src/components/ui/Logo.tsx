import { LifeBuoy as Icon } from "lucide-react";

export default function Logo({ className }: { className?: string }) {
  return (
    <div
      className={`flex items-center text-xl font-bold tracking-tight gap-2 ${className}`}
    >
      <Icon className="w-8 h-8 ml-2 bg-blue-950 text-blue-100 p-2 rounded-md" />
      <span>ResolveDesk</span>
    </div>
  );
}
