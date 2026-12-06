import { Link } from "@tanstack/react-router";
import { Button, Separator } from "@heroui/react";
import {
  LayoutDashboardIcon,
  ArrowLeftRightIcon,
  WalletIcon,
  PieChartIcon,
  ChevronRightIcon,
  CalendarClockIcon,
  SettingsIcon,
  HelpCircleIcon,
  CreditCardIcon,
  LandmarkIcon,
  TrendingUpIcon,
  ListFilterIcon,
  SmartphoneIcon,
  XIcon,
} from "lucide-react";
import HeaderUser from "../integrations/clerk/header-user";
import { formatCurrency } from "../../lib/format";
import { useState } from "react";
import { AppSettingsModal } from "../features/settings/AppSettingsModal";

export type SidebarAccount = {
  type: string;
  group: string;
  balance: number;
};

function getSidebarIcon(type: string) {
  if (type === "credit")
    return <CreditCardIcon size={16} className="text-primary" />;
  if (type === "cash")
    return <LandmarkIcon size={16} className="text-success" />;
  if (type === "investment")
    return <TrendingUpIcon size={16} className="text-warning" />;
  if (type === "loan") return <WalletIcon size={16} className="text-danger" />;
  return <PieChartIcon size={16} className="text-default-400" />;
}

function SidebarLink({
  to,
  icon,
  label,
  search,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  search?: Record<string, unknown>;
}) {
  return (
    <Link
      to={to}
      search={search}
      activeProps={{ className: "bg-primary/20 text-primary font-semibold hover:bg-primary/30" }}
      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-default-600 transition-colors hover:bg-default-200"
    >
      <span>{icon}</span>
      <span className="text-sm">{label}</span>
    </Link>
  );
}

function SidebarStaticItem({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-default-500/90 transition-colors hover:bg-default-200 hover:text-foreground"
    >
      <span>{icon}</span>
      <span className="text-sm font-medium">{label}</span>
    </button>
  );
}

export function AppSidebar({
  sidebarAccounts,
  onClose,
}: {
  sidebarAccounts: SidebarAccount[];
  onClose?: () => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    () => new Set(),
  );

  const assets = sidebarAccounts.filter((acc) =>
    ["cash", "investment", "real_estate"].includes(acc.type),
  );
  const liabilities = sidebarAccounts.filter((acc) =>
    ["credit", "loan"].includes(acc.type),
  );
  const other = sidebarAccounts.filter(
    (acc) =>
      !["cash", "investment", "real_estate", "credit", "loan"].includes(
        acc.type,
      ),
  );

  const sections = [
    { title: "Assets", items: assets },
    { title: "Liabilities", items: liabilities },
    { title: "Other", items: other },
  ].filter((section) => section.items.length > 0);

  const toggleSection = (title: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  };

  return (
    <div className="flex h-full flex-col gap-3 px-3 pb-4 pt-3">
      {/* Logo + User */}
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="flex items-center gap-2.5 hover:opacity-85 transition-opacity"
        >
          <img src="/favicon.svg" alt="Monai" className="h-8 w-8" />
          <span className="font-black text-xl tracking-tight text-foreground">
            MONAI
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <HeaderUser />
          {onClose ? (
            <Button
              variant="ghost"
              isIconOnly
              size="sm"
              className="rounded-full"
              aria-label="Close sidebar"
              onPress={onClose}
            >
              <XIcon size={16} />
            </Button>
          ) : null}
        </div>
      </div>

      <nav className="flex flex-col gap-1" onClickCapture={onClose}>
        <SidebarLink
          to="/"
          icon={<LayoutDashboardIcon size={18} />}
          label="Dashboard"
        />
        <SidebarLink
          to="/transactions"
          icon={<ArrowLeftRightIcon size={18} />}
          label="Transactions"
        />
        <SidebarLink
          to="/accounts"
          icon={<WalletIcon size={18} />}
          label="Accounts"
        />
        <SidebarLink
          to="/investments"
          icon={<TrendingUpIcon size={18} />}
          label="Investments"
        />
        <SidebarLink
          to="/categories"
          icon={<PieChartIcon size={18} />}
          label="Categories"
        />
        <SidebarLink
          to="/rules"
          search={{ pattern: undefined }}
          icon={<ListFilterIcon size={18} />}
          label="Rules"
        />
        <SidebarLink
          to="/recurrings"
          icon={<CalendarClockIcon size={18} />}
          label="Recurrings"
        />
        <SidebarLink
          to="/shortcuts"
          icon={<SmartphoneIcon size={18} />}
          label="Shortcuts & iPad"
        />
      </nav>

      {/* Account Summary */}
      <Separator className="my-1 bg-divider/50" />
      <div className="min-h-0 flex-1">
        <div className="mb-2 px-2" />
        <div className="h-full overflow-y-auto pr-1">
          {sections.length > 0 ? (
            <div className="flex flex-col gap-3 pb-2">
              {sections.map((section) => (
                <div key={section.title} className="space-y-1">
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-default-400 transition-colors hover:bg-primary/10"
                    onClick={() => toggleSection(section.title)}
                    aria-expanded={expandedSections.has(section.title)}
                  >
                    <ChevronRightIcon
                      size={12}
                      className={expandedSections.has(section.title) ? "rotate-90 transition-transform" : "transition-transform"}
                    />
                    <span>{section.title}</span>
                  </button>
                  {expandedSections.has(section.title)
                    ? section.items.map((acc) => (
                        <div
                          key={acc.type}
                          className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 transition-colors hover:bg-primary/10"
                        >
                          <div className="flex items-center gap-2">
                            {getSidebarIcon(acc.type)}
                            <span className="text-sm font-medium text-default-600">
                              {acc.group}
                            </span>
                          </div>
                          <span className="text-sm font-semibold tabular-nums text-default-500">
                            {formatCurrency(acc.balance)}
                          </span>
                        </div>
                      ))
                    : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="px-2 py-2 text-sm text-default-400">
              No accounts linked
            </div>
          )}
        </div>
      </div>

      {/* Bottom Actions */}
      <div className="mt-auto flex flex-col gap-2">
        <Separator className="bg-divider/50" />
        <div className="flex flex-col gap-1 px-1">
          <SidebarStaticItem
            icon={<SettingsIcon size={18} />}
            label="Settings"
            onClick={() => setSettingsOpen(true)}
          />
          <SidebarStaticItem
            icon={<HelpCircleIcon size={18} />}
            label="Get Help"
          />
        </div>
        <div className="h-1" />
      </div>
      <AppSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
