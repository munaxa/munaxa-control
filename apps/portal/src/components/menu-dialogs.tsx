'use client';

import { type ReactNode, useState } from 'react';

import {
  Button,
  type ButtonVariant,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@munaxa/ui';

import type { FormState } from '@/app/actions';

import { ActionDialog } from './quick-action';

type Action = (state: FormState, data: FormData) => Promise<FormState>;

/** One line of a ⋯ menu: a link, or a dialog that asks once before it changes anything. */
export type MenuEntry =
  | {
      readonly id: string;
      readonly label: string;
      readonly hint?: string;
      readonly href: string;
      readonly destructive?: false;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly hint?: string;
      readonly destructive?: boolean;
      readonly dialog: {
        readonly title: string;
        readonly description: string;
        /** Without an action the dialog only shows (a list of licences). */
        readonly action?: Action;
        readonly confirmLabel?: string;
        readonly hidden?: Readonly<Record<string, string | number>>;
        readonly wide?: boolean;
        readonly body?: ReactNode;
      };
    };

/**
 * The ⋯ menu (owner, 20 Dec 2026): the actions needed now and then, out of the way of the ones
 * used every day. Each opens its own small dialog, like every other button in Control.
 */
export function MoreMenu({
  label,
  entries,
  variant = 'outline',
  size = 'sm',
}: {
  /** The button's words; "⋯" alone is named for screen readers by `label`. */
  label: string;
  entries: readonly MenuEntry[];
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
}): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  if (entries.length === 0) return null;
  const firstDestructive = entries.findIndex((e) => e.destructive === true);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size={size} variant={variant} aria-label={label}>
            {size === 'sm' ? '⋯' : `⋯ ${label}`}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {entries.map((entry, index) => (
            <div key={entry.id}>
              {index === firstDestructive && index > 0 && <DropdownMenuSeparator />}
              {'href' in entry ? (
                <DropdownMenuItem asChild>
                  <a href={entry.href} className="flex flex-col items-start gap-0.5">
                    <span>{entry.label}</span>
                    {entry.hint !== undefined && (
                      <span className="text-xs text-muted-foreground">{entry.hint}</span>
                    )}
                  </a>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onSelect={() => setOpen(entry.id)}
                  className="flex flex-col items-start gap-0.5"
                >
                  <span className={entry.destructive === true ? 'text-red-700' : undefined}>
                    {entry.label}
                  </span>
                  {entry.hint !== undefined && (
                    <span className="text-xs text-muted-foreground">{entry.hint}</span>
                  )}
                </DropdownMenuItem>
              )}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {entries.map((entry) =>
        'dialog' in entry ? (
          <ActionDialog
            key={entry.id}
            open={open === entry.id}
            onClose={() => setOpen(null)}
            title={entry.dialog.title}
            description={entry.dialog.description}
            {...(entry.dialog.action !== undefined && { action: entry.dialog.action })}
            {...(entry.dialog.confirmLabel !== undefined && {
              confirmLabel: entry.dialog.confirmLabel,
            })}
            {...(entry.destructive === true && { tone: 'bad' as const })}
            {...(entry.dialog.hidden !== undefined && { hidden: entry.dialog.hidden })}
            wide={entry.dialog.wide === true}
          >
            {entry.dialog.body}
          </ActionDialog>
        ) : null,
      )}
    </>
  );
}
