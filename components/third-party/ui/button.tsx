import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import {
  glass,
  glassControlHover,
  secondaryInteractive,
} from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "organic-focus cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none    aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "organic-focus-solid bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
        destructive:
          "organic-focus-deep bg-destructive text-white shadow-xs hover:bg-destructive/90   dark:bg-destructive/60",
        outline:
          "organic-lumen-interactive border bg-background shadow-xs hover:text-foreground dark:bg-input/30 dark:border-input",
        secondary: "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
        secondaryInteractive: `${secondaryInteractive()} hover:scale-[1.02] active:scale-[0.98]`,
        ghost: `${glassControlHover} organic-lumen-interactive hover:text-foreground`,
        link: "text-primary underline-offset-4 hover:underline",
        glass: `${glass()} active:scale-95 hover:scale-105 transition-all duration-300`,
        none: "bg-transparent border-0 shadow-none font-normal hover:bg-transparent hover:opacity-90 active:scale-100",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      data-slot="button"
      {...props}
    />
  );
}

export { Button, buttonVariants };
