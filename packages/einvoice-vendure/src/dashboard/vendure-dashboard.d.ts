declare module "@vendure/dashboard" {
  import type * as React from "react";

  export const LS_KEY_SESSION_TOKEN: string;
  export const LS_KEY_SELECTED_CHANNEL_TOKEN: string;

  export interface PageContextValue {
    pageId?: string;
    entity?: Record<string, unknown>;
  }

  export interface PageBlockLocation {
    pageId: string;
    position: { blockId: string; order: "before" | "after" | "replace" };
    column: "main" | "side" | "full";
  }

  export interface DashboardPageBlockDefinition {
    id: string;
    title?: React.ReactNode;
    description?: React.ReactNode;
    location: PageBlockLocation;
    component?: React.FunctionComponent<{ context: PageContextValue }>;
    shouldRender?: (context: PageContextValue) => boolean;
    requiresPermission?: string | string[];
  }

  export interface DashboardActionBarItem {
    pageId: string;
    component: React.FunctionComponent<{ context: PageContextValue }>;
    type?: "button" | "dropdown";
    requiresPermission?: string | string[];
    id?: string;
    position?: { itemId: string; order: "before" | "after" | "replace" };
  }

  export interface DashboardExtension {
    pageBlocks?: DashboardPageBlockDefinition[];
    actionBarItems?: DashboardActionBarItem[];
  }

  export function defineDashboardExtension(extension: DashboardExtension): void;

  export const api: {
    query<T = unknown, V extends object = object>(document: string, variables?: V): Promise<T>;
    mutate<T = unknown, V extends object = object>(document: string, variables: V): Promise<T>;
  };

  export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    size?: "default" | "sm" | "lg" | "icon";
  }

  export function Button(props: ButtonProps): React.ReactElement;

  export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
    variant?:
      | "default"
      | "primary"
      | "secondary"
      | "destructive"
      | "outline"
      | "ghost"
      | "success"
      | "warning"
      | "link";
  }

  export function Badge(props: BadgeProps): React.ReactElement;
}
