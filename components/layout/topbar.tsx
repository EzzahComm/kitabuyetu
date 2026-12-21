'use client';

import { WebsiteManagerLink } from '@/components/layout/website-manager-link';
import { Menu, Bell } from 'lucide-react';
import Link from 'next/link';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useAuth } from '@/lib/auth/context';
import { openCommandPalette } from '@/components/layout/command-palette';
import { SearchTrigger } from '@/components/shared/search-trigger';

interface TopBarProps {
  onMenuClick: () => void;
}

export function TopBar({ onMenuClick }: TopBarProps) {
  const { user } = useAuth();

  const initials = user ? `${user.firstName[0]}${user.lastName[0]}`.toUpperCase() : '??';

  return (
    <header className="h-16 border-b bg-background flex items-center gap-4 px-4 lg:px-6">
      <button
        aria-label="Open menu"
        onClick={onMenuClick}
        className="lg:hidden min-h-11 min-w-11 p-2 -ml-2 rounded-md text-muted-foreground hover:text-foreground"
      >
        <Menu size={20} />
      </button>

      {/* Global search — opens the ⌘K command palette */}
      <SearchTrigger variant="dashboard" onOpen={openCommandPalette} placeholder="Search or jump to…" />

      <div className="flex items-center gap-3">
        <WebsiteManagerLink />
        <Link
          href="/me/notifications"
          aria-label="Notifications"
          className="grid size-11 place-items-center rounded-md hover:bg-accent"
        >
          <Bell size={18} />
        </Link>
        <Avatar className="h-8 w-8">
          <AvatarFallback className="bg-brand-500 text-white text-xs font-semibold">{initials}</AvatarFallback>
        </Avatar>
      </div>
    </header>
  );
}
