export type HarnessSvgElement =
  | {
      readonly tag: "path";
      readonly d: string;
      readonly fill?: "currentColor" | "none";
      readonly fillRule?: "evenodd" | "nonzero";
      readonly clipRule?: "evenodd" | "nonzero";
      readonly stroke?: "currentColor" | "none";
      readonly strokeWidth?: number;
      readonly strokeLinecap?: "butt" | "round" | "square";
      readonly strokeLinejoin?: "miter" | "round" | "bevel";
      readonly opacity?: number;
      readonly strokeOpacity?: number;
      readonly transform?: string;
    }
  | {
      readonly tag: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly fill?: "currentColor" | "none";
      readonly stroke?: "currentColor" | "none";
      readonly strokeWidth?: number;
      readonly opacity?: number;
    }
  | {
      readonly tag: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx?: number;
      readonly ry?: number;
      readonly fill?: "currentColor" | "none";
      readonly stroke?: "currentColor" | "none";
      readonly strokeWidth?: number;
      readonly opacity?: number;
    }
  | {
      readonly tag: "line";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly stroke?: "currentColor" | "none";
      readonly strokeWidth?: number;
      readonly strokeLinecap?: "butt" | "round" | "square";
      readonly strokeOpacity?: number;
    }
  | {
      readonly tag: "polygon";
      readonly points: string;
      readonly fill?: "currentColor" | "none";
      readonly stroke?: "currentColor" | "none";
      readonly strokeWidth?: number;
    };

export interface HarnessSvgDefinition {
  readonly viewBox: string;
  readonly fill?: "currentColor" | "none";
  readonly fillRule?: "evenodd" | "nonzero";
  readonly elements: readonly HarnessSvgElement[];
}
