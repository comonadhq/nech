import { describe, expect, test } from "bun:test";
import { accordion } from "@ui-sdk/core/accordion";
import { collapsible } from "@ui-sdk/core/collapsible";
import { drawer } from "@ui-sdk/core/drawer";
import { fileInput } from "@ui-sdk/core/file-input";
import { listbox } from "@ui-sdk/core/listbox";
import { menu } from "@ui-sdk/core/menu";
import { meter } from "@ui-sdk/core/meter";
import { pagination } from "@ui-sdk/core/pagination";
import { passwordInput } from "@ui-sdk/core/password-input";
import { popover } from "@ui-sdk/core/popover";
import { progress } from "@ui-sdk/core/progress";
import { handlers } from "@ui-sdk/core/renderer";
import { resizable } from "@ui-sdk/core/resizable";
import { segmentedControl } from "@ui-sdk/core/segmented-control";
import { switchPrimitive } from "@ui-sdk/core/switch";
import { partAttrs, partPresent, partState } from "@ui-sdk/core/testing";
import { toastRegion } from "@ui-sdk/core/toast";
import { tooltip } from "@ui-sdk/core/tooltip";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CopyCodeBlock,
  createOverlays,
  createToaster,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHandle,
  DrawerTitle,
  DrawerTrigger,
  Field,
  FieldLabel,
  FileInput,
  FileInputDropzone,
  FileInputList,
  FileInputTrigger,
  Input,
  Label,
  Listbox,
  ListboxItem,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Meter,
  MeterIndicator,
  MeterLabel,
  MeterTrack,
  MeterValue,
  OverlayHost,
  Pagination,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
  Resizable,
  ResizableHandle,
  ResizablePanel,
  resolveDrawerContentClass,
  ScrollArea,
  ScrollRegion,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
  ShellFrame,
  ShellHeader,
  ShellMain,
  ShellSidebar,
  Switch,
  SwitchThumb,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
  TOAST_REGION_CLASS,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProgress,
  ToastRegion,
  ToastTitle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuList,
  type DrawerSide,
  type DrawerSideInput,
} from "../src/index";

function dispatchButtonKeyboard(
  part: Parameters<typeof handlers>[0],
  key: "Enter" | " ",
): boolean {
  const partHandlers = handlers(part);
  const targetElement = {
    tagName: "DIV",
    isContentEditable: false,
    matches: () => false,
    getAttribute: (name: string) => (name === "role" ? "button" : null),
    click: () => {
      partHandlers.click?.(new Event("click", { cancelable: true }));
    },
  };
  Object.defineProperty(part, "el", {
    value: targetElement,
    configurable: true,
    writable: true,
  });
  const down = new Event("keydown", { cancelable: true });
  Object.defineProperties(down, {
    key: { value: key },
    target: { value: targetElement },
    currentTarget: { value: targetElement },
  });
  partHandlers.keydown?.(down);
  if (key === " ") {
    const up = new Event("keyup", { cancelable: true });
    Object.defineProperties(up, {
      key: { value: key },
      target: { value: targetElement },
      currentTarget: { value: targetElement },
    });
    partHandlers.keyup?.(up);
  }
  return down.defaultPrevented;
}

describe("@nech/ui primitives on @ui-sdk 0.1.0-beta.26", () => {
  test("[control:b01-token-fix] Checkbox uses focus-visible:outline-focus-ring and never outline-focus", () => {
    const html = renderToStaticMarkup(<Checkbox aria-label="Accept terms" />);
    expect(html).toContain("focus-visible:outline-focus-ring");
    expect(html).not.toMatch(/outline-focus(?:[\s"']|$)/);
    expect(html).toContain('role="checkbox"');
  });

  test("[control:b01-ui-primitives] all 17 new wrapped primitives enforce @ui-sdk/core/testing ARIA contracts and state transitions", () => {
    const collapsibleInstance = collapsible({
      id: "t-col",
      defaultOpen: false,
    });
    expect(collapsibleInstance.get().open).toBe(false);
    expect(
      partAttrs(collapsibleInstance.part("trigger"))["aria-expanded"],
    ).toBe("false");
    expect(partPresent(collapsibleInstance.part("panel"))).toBe(false);
    expect(
      dispatchButtonKeyboard(collapsibleInstance.part("trigger"), "Enter"),
    ).toBe(true);
    expect(collapsibleInstance.get().open).toBe(true);
    expect(
      partAttrs(collapsibleInstance.part("trigger"))["aria-expanded"],
    ).toBe("true");
    expect(partPresent(collapsibleInstance.part("panel"))).toBe(true);
    expect(partState(collapsibleInstance.part("root")).open).toBe(true);
    expect(
      dispatchButtonKeyboard(collapsibleInstance.part("trigger"), " "),
    ).toBe(true);
    expect(collapsibleInstance.get().open).toBe(false);
    collapsibleInstance.destroy();

    const accordionInstance = accordion({
      id: "t-acc",
      defaultValue: ["one"],
    });
    expect(
      partAttrs(accordionInstance.part("trigger", { value: "one" }))[
        "aria-expanded"
      ],
    ).toBe("true");
    expect(
      partAttrs(accordionInstance.part("trigger", { value: "two" }))[
        "aria-expanded"
      ],
    ).toBe("false");
    expect(
      dispatchButtonKeyboard(
        accordionInstance.part("trigger", { value: "two" }),
        "Enter",
      ),
    ).toBe(true);
    expect(accordionInstance.get().value).toEqual(["two"]);
    expect(
      partAttrs(accordionInstance.part("trigger", { value: "two" }))[
        "aria-expanded"
      ],
    ).toBe("true");
    accordionInstance.destroy();

    const drawerInstance = drawer({
      id: "t-drw",
      defaultOpen: false,
      side: "right",
    });
    expect(partAttrs(drawerInstance.part("trigger"))["aria-haspopup"]).toBe(
      "dialog",
    );
    expect(partPresent(drawerInstance.part("content"))).toBe(false);
    expect(
      dispatchButtonKeyboard(drawerInstance.part("trigger"), "Enter"),
    ).toBe(true);
    expect(drawerInstance.get().open).toBe(true);
    expect(partPresent(drawerInstance.part("content"))).toBe(true);
    drawerInstance.api.close();
    expect(drawerInstance.get().open).toBe(false);
    drawerInstance.destroy();

    const fileInputInstance = fileInput({
      id: "t-file",
      accept: "text/plain",
    });
    expect(partAttrs(fileInputInstance.part("root"))["data-slot"]).toBe(
      "file-input",
    );
    expect(partAttrs(fileInputInstance.part("trigger")).type).toBe("button");
    fileInputInstance.destroy();

    const menuInstance = menu({ id: "t-mnu", defaultOpen: false });
    expect(partAttrs(menuInstance.part("trigger"))["aria-haspopup"]).toBe(
      "menu",
    );
    expect(partPresent(menuInstance.part("content"))).toBe(false);
    menuInstance.api.open();
    expect(menuInstance.get().open).toBe(true);
    expect(partPresent(menuInstance.part("content"))).toBe(true);
    menuInstance.destroy();

    const popoverInstance = popover({ id: "t-pop", defaultOpen: false });
    expect(partAttrs(popoverInstance.part("trigger"))["aria-expanded"]).toBe(
      "false",
    );
    expect(
      dispatchButtonKeyboard(popoverInstance.part("trigger"), "Enter"),
    ).toBe(true);
    expect(popoverInstance.get().open).toBe(true);
    expect(partAttrs(popoverInstance.part("trigger"))["aria-expanded"]).toBe(
      "true",
    );
    expect(dispatchButtonKeyboard(popoverInstance.part("trigger"), " ")).toBe(
      true,
    );
    expect(popoverInstance.get().open).toBe(false);
    popoverInstance.destroy();

    const tooltipInstance = tooltip({ id: "t-tip", defaultOpen: false });
    expect(tooltipInstance.get().open).toBe(false);
    expect(partState(tooltipInstance.part("content")).open).toBe(false);
    tooltipInstance.api.open();
    expect(tooltipInstance.get().open).toBe(true);
    expect(partState(tooltipInstance.part("content")).open).toBe(true);
    tooltipInstance.destroy();

    const passwordInstance = passwordInput({
      id: "t-pwd",
      defaultValue: "secret",
    });
    expect(partAttrs(passwordInstance.part("control")).type).toBe("password");
    expect(partAttrs(passwordInstance.part("toggle"))["aria-pressed"]).toBe(
      "false",
    );
    passwordInstance.api.setVisible(true);
    expect(passwordInstance.get().visible).toBe(true);
    expect(partAttrs(passwordInstance.part("control")).type).toBe("text");
    expect(partAttrs(passwordInstance.part("toggle"))["aria-pressed"]).toBe(
      "true",
    );
    passwordInstance.destroy();

    const switchInstance = switchPrimitive({
      id: "t-sw",
      defaultChecked: false,
    });
    expect(partAttrs(switchInstance.part("root")).role).toBe("switch");
    expect(partAttrs(switchInstance.part("root"))["aria-checked"]).toBe(
      "false",
    );
    expect(typeof handlers(switchInstance.part("root")).keydown).toBe(
      "function",
    );
    handlers(switchInstance.part("root")).click?.(
      new Event("click", { cancelable: true }),
    );
    expect(switchInstance.get().checked).toBe(true);
    expect(partAttrs(switchInstance.part("root"))["aria-checked"]).toBe("true");
    switchInstance.destroy();

    const listboxInstance = listbox({ id: "t-lb", defaultValue: "alpha" });
    expect(partAttrs(listboxInstance.part("root")).role).toBe("listbox");
    expect(
      partAttrs(listboxInstance.part("item", { value: "alpha" }))[
        "aria-selected"
      ],
    ).toBe("true");
    listboxInstance.api.setValue("beta");
    expect(listboxInstance.get().value).toBe("beta");
    expect(
      partAttrs(listboxInstance.part("item", { value: "beta" }))[
        "aria-selected"
      ],
    ).toBe("true");
    listboxInstance.destroy();

    const paginationInstance = pagination({
      id: "t-pg",
      pageCount: 5,
      defaultPage: 2,
    });
    expect(
      partAttrs(paginationInstance.part("link", { page: 2 }))["aria-current"],
    ).toBe("page");
    paginationInstance.api.next();
    expect(paginationInstance.get().page).toBe(3);
    paginationInstance.destroy();

    const meterInstance = meter({
      id: "t-mtr",
      value: 75,
      min: 0,
      max: 100,
    });
    expect(partAttrs(meterInstance.part("root")).role).toBe("meter");
    expect(partAttrs(meterInstance.part("root"))["aria-valuenow"]).toBe("75");
    meterInstance.destroy();

    const progressInstance = progress({
      id: "t-prg",
      value: 40,
      min: 0,
      max: 100,
    });
    expect(partAttrs(progressInstance.part("root")).role).toBe("progressbar");
    expect(partAttrs(progressInstance.part("root"))["aria-valuenow"]).toBe(
      "40",
    );
    progressInstance.destroy();

    const resizableInstance = resizable({
      id: "t-res",
      orientation: "horizontal",
    });
    expect(partAttrs(resizableInstance.part("handle")).role).toBe("separator");
    resizableInstance.destroy();

    const segmentedInstance = segmentedControl({
      id: "t-seg",
      defaultValue: "all",
    });
    expect(partAttrs(segmentedInstance.part("root")).role).toBe("radiogroup");
    expect(
      partAttrs(segmentedInstance.part("item", { value: "all" }))[
        "aria-checked"
      ],
    ).toBe("true");
    handlers(segmentedInstance.part("item", { value: "dms" })).click?.(
      new Event("click", { cancelable: true }),
    );
    expect(segmentedInstance.get().value).toBe("dms");
    expect(
      partAttrs(segmentedInstance.part("item", { value: "dms" }))[
        "aria-checked"
      ],
    ).toBe("true");
    segmentedInstance.destroy();

    const localToaster = createToaster();
    const toastId = localToaster({
      title: "Saved",
      description: "Changes synced",
      action: { label: "View", onAction: () => undefined },
      cancel: { label: "Undo", onCancel: () => undefined },
    });
    expect(localToaster.toasts()).toHaveLength(1);
    const regionInstance = toastRegion({
      id: "t-toast",
      toaster: localToaster,
    });
    expect(partAttrs(regionInstance.part("region"))["data-slot"]).toBe(
      "toast-region",
    );
    expect(
      partAttrs(regionInstance.part("root", { id: toastId }))["data-slot"],
    ).toBe("toast");
    expect(
      partAttrs(regionInstance.part("title", { id: toastId }))["data-slot"],
    ).toBe("toast-title");
    expect(
      partAttrs(regionInstance.part("description", { id: toastId }))[
        "data-slot"
      ],
    ).toBe("toast-description");
    expect(
      partAttrs(regionInstance.part("action", { id: toastId }))["data-slot"],
    ).toBe("toast-action");
    expect(
      partAttrs(regionInstance.part("close", { id: toastId }))["data-slot"],
    ).toBe("toast-close");
    expect(regionInstance.get().side).toBe("bottom");
    const escapeEvent = new Event("keydown", { cancelable: true });
    Object.defineProperty(escapeEvent, "key", { value: "Escape" });
    handlers(regionInstance.part("root", { id: toastId })).keydown?.(
      escapeEvent,
    );
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(localToaster.toasts()).toHaveLength(0);
    regionInstance.destroy();

    const localOverlays = createOverlays();
    expect(localOverlays.hasHost()).toBe(false);
    let overlayNotifications = 0;
    const unsubscribeOverlays = localOverlays.subscribe(() => {
      overlayNotifications += 1;
    });
    const releaseHost = localOverlays.attachHost();
    expect(localOverlays.hasHost()).toBe(true);
    const entryId = localOverlays.mount("toaster", { toaster: localToaster });
    expect(localOverlays.entries()).toHaveLength(1);
    expect(overlayNotifications).toBeGreaterThanOrEqual(1);
    localOverlays.unmount(entryId);
    expect(localOverlays.entries()).toHaveLength(0);
    releaseHost();
    unsubscribeOverlays();
    expect(localOverlays.hasHost()).toBe(false);
  });

  test("[control:b01-ui-ssr] all 34 @nech/ui wrappers render cleanly under React SSR", () => {
    const toaster = createToaster();
    toaster({
      title: "Saved",
      description: "Changes synced",
      action: { label: "View", onAction: () => undefined },
      cancel: { label: "Undo", onCancel: () => undefined },
    });
    const html = renderToStaticMarkup(
      <ShellFrame>
        <ShellMain>
          <Card>
            <CardHeader>
              <CardTitle>Primitives</CardTitle>
            </CardHeader>
            <CardContent>
              <Alert tone="info">
                <AlertTitle>Notice</AlertTitle>
                <AlertDescription>Ready</AlertDescription>
              </Alert>
              <Avatar>
                <AvatarFallback>NE</AvatarFallback>
              </Avatar>
              <Badge>Active</Badge>
              <Button type="button">Save</Button>
              <Checkbox aria-label="Agree" />
              <Field>
                <FieldLabel>Name</FieldLabel>
                <Input aria-label="Name" />
              </Field>
              <Label htmlFor="notes">Notes</Label>
              <Textarea id="notes" />
              <Separator />
              <ScrollArea>Body</ScrollArea>
              <Select defaultValue="a">
                <SelectTrigger aria-label="Choice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="a">Alpha</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
              <Tabs defaultValue="t1">
                <TabsList aria-label="Views">
                  <TabsTab value="t1">Tab 1</TabsTab>
                </TabsList>
                <TabsPanel value="t1">Tab panel</TabsPanel>
              </Tabs>
              <Dialog>
                <DialogTrigger>Open dialog</DialogTrigger>
                <DialogContent>
                  <DialogTitle>Dialog title</DialogTitle>
                </DialogContent>
              </Dialog>
              <AlertDialog>
                <AlertDialogTrigger>Delete</AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Confirm</AlertDialogTitle>
                  <AlertDialogDescription>Sure?</AlertDialogDescription>
                  <AlertDialogClose>Cancel</AlertDialogClose>
                </AlertDialogContent>
              </AlertDialog>
              <Command>
                <CommandInput aria-label="Search commands" />
                <CommandList>
                  <CommandItem value="go">Go</CommandItem>
                </CommandList>
              </Command>
              <TriggerMenu triggers={[{ char: "@" }]}>
                <TriggerMenuInput aria-label="Mention" />
                <TriggerMenuContent>
                  <TriggerMenuList>
                    <TriggerMenuItem value="alice">Alice</TriggerMenuItem>
                  </TriggerMenuList>
                </TriggerMenuContent>
              </TriggerMenu>
              <Combobox>
                <ComboboxInput aria-label="Pick item" />
                <ComboboxContent>
                  <ComboboxList>
                    <ComboboxItem value="one">One</ComboboxItem>
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              <Drawer side="right">
                <DrawerTrigger>Open drawer</DrawerTrigger>
                <DrawerBackdrop />
                <DrawerContent>
                  <DrawerHandle aria-label="Resize drawer" />
                  <DrawerTitle>Thread</DrawerTitle>
                  <DrawerDescription>Replies</DrawerDescription>
                  <DrawerClose>Close</DrawerClose>
                </DrawerContent>
              </Drawer>
              <Collapsible defaultOpen={false}>
                <CollapsibleTrigger>Payload</CollapsibleTrigger>
                <CollapsiblePanel>Hidden body</CollapsiblePanel>
              </Collapsible>
              <FileInput accept="text/plain">
                <FileInputDropzone>
                  <FileInputTrigger>Attach file</FileInputTrigger>
                </FileInputDropzone>
                <FileInputList />
              </FileInput>
              <Menu>
                <MenuTrigger>More</MenuTrigger>
                <MenuContent>
                  <MenuItem value="edit">Edit</MenuItem>
                </MenuContent>
              </Menu>
              <Popover>
                <PopoverTrigger>Inspect</PopoverTrigger>
                <PopoverContent>
                  <PopoverTitle>Meta</PopoverTitle>
                  <PopoverDescription>Read-only</PopoverDescription>
                </PopoverContent>
              </Popover>
              <Tooltip>
                <TooltipTrigger>Hint</TooltipTrigger>
                <TooltipContent>Details</TooltipContent>
              </Tooltip>
              <PasswordInput defaultValue="">
                <PasswordInputControl aria-label="Password" />
                <PasswordInputToggle>Show password</PasswordInputToggle>
              </PasswordInput>
              <Switch aria-label="Enable oversight">
                <SwitchThumb />
              </Switch>
              <Listbox aria-label="Agents" defaultValue="agent-1">
                <ListboxItem value="agent-1">Agent 1</ListboxItem>
              </Listbox>
              <Pagination aria-label="Pages" pageCount={3} defaultPage={1}>
                <PaginationList>
                  <PaginationItem>
                    <PaginationPrevious>Prev</PaginationPrevious>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationLink page={1}>1</PaginationLink>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext>Next</PaginationNext>
                  </PaginationItem>
                </PaginationList>
              </Pagination>
              <Meter value={60} min={0} max={100}>
                <MeterLabel>Quota</MeterLabel>
                <MeterTrack>
                  <MeterIndicator />
                </MeterTrack>
                <MeterValue />
              </Meter>
              <Progress value={50} min={0} max={100}>
                <ProgressLabel>Progress</ProgressLabel>
                <ProgressTrack>
                  <ProgressIndicator />
                </ProgressTrack>
                <ProgressValue />
              </Progress>
              <Resizable orientation="horizontal">
                <ResizablePanel id="a" defaultSize={60}>
                  Left
                </ResizablePanel>
                <ResizableHandle aria-label="Resize panels" />
                <ResizablePanel id="b" defaultSize={40}>
                  Right
                </ResizablePanel>
              </Resizable>
              <SegmentedControl aria-label="Filter" defaultValue="all">
                <SegmentedControlItem value="all">All</SegmentedControlItem>
                <SegmentedControlItem value="dms">DMs</SegmentedControlItem>
                <SegmentedControlIndicator />
              </SegmentedControl>
              <Accordion defaultValue={["faq-1"]}>
                <AccordionItem value="faq-1">
                  <AccordionHeader>
                    <AccordionTrigger>Question</AccordionTrigger>
                  </AccordionHeader>
                  <AccordionPanel>Answer</AccordionPanel>
                </AccordionItem>
              </Accordion>
              <ToastRegion toaster={toaster}>
                {(activeToast) => (
                  <Toast>
                    <ToastTitle />
                    <ToastDescription />
                    <ToastAction />
                    <ToastClose
                      {...(activeToast.cancel?.onCancel !== undefined
                        ? { action: activeToast.cancel.onCancel }
                        : {})}
                    >
                      {activeToast.cancel?.label ?? "Dismiss"}
                    </ToastClose>
                    <ToastProgress />
                  </Toast>
                )}
              </ToastRegion>
              <OverlayHost />
            </CardContent>
          </Card>
        </ShellMain>
      </ShellFrame>,
    );

    expect(html).toContain('role="switch"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="meter"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Attach file");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("data-[optimum]");
    expect(html).toContain("--segmented-control-indicator-left");
    expect(html).toContain("--segmented-control-indicator-width");
    expect(html).toContain('data-slot="toast-region"');
    expect(typeof Toast).toBe("function");
    expect(typeof ToastTitle).toBe("function");
    expect(typeof ToastDescription).toBe("function");
    expect(typeof ToastAction).toBe("function");
    expect(typeof ToastClose).toBe("function");
    expect(typeof ToastProgress).toBe("function");
  });

  test("[control:b01-ui-responsive-primitives] DrawerContent sides are disjoint and mobile overlays stay within 390px bounds", () => {
    const sides: readonly DrawerSide[] = ["left", "right", "top", "bottom"];
    const expectedEdge: Record<DrawerSide, readonly [string, string]> = {
      left: ["left-0", "border-r"],
      right: ["right-0", "border-l"],
      top: ["top-0", "border-b"],
      bottom: ["bottom-0", "border-t"],
    };

    const classBySide = new Map<DrawerSide, ReadonlySet<string>>();
    for (const side of sides) {
      const classes = resolveDrawerContentClass(side);
      const tokens = new Set(classes.split(/\s+/));
      classBySide.set(side, tokens);
      const [edgeToken, borderToken] = expectedEdge[side];
      expect(tokens.has(edgeToken)).toBe(true);
      expect(tokens.has(borderToken)).toBe(true);
      for (const other of sides) {
        if (other === side) continue;
        const [otherEdge, otherBorder] = expectedEdge[other];
        expect(tokens.has(otherEdge)).toBe(false);
        expect(tokens.has(otherBorder)).toBe(false);
      }
    }
    expect(classBySide.size).toBe(4);

    const omittedInput: DrawerSideInput = undefined;
    const omittedClasses = resolveDrawerContentClass(omittedInput);
    expect(omittedClasses).toContain("data-[side=left]:left-0");
    expect(omittedClasses).toContain("data-[side=right]:right-0");
    expect(omittedClasses).toContain("data-[side=top]:top-0");
    expect(omittedClasses).toContain("data-[side=bottom]:bottom-0");
    expect(omittedClasses.split(/\s+/)).not.toContain("right-0");

    const leftDrawerHtml = renderToStaticMarkup(
      <Drawer defaultOpen side="left">
        <DrawerContent className="w-[min(20rem,88vw)] max-w-none">
          <DrawerTitle>Navigation</DrawerTitle>
        </DrawerContent>
      </Drawer>,
    );
    expect(leftDrawerHtml).toContain("left-0");
    expect(leftDrawerHtml).toContain("border-r");
    expect(leftDrawerHtml).toContain("w-[min(20rem,88vw)]");
    expect(leftDrawerHtml).toContain("max-w-none");
    expect(leftDrawerHtml).not.toContain("max-w-lg");
    expect(leftDrawerHtml).not.toMatch(/\sside="left"/);

    const defaultRightDrawerHtml = renderToStaticMarkup(
      <Drawer defaultOpen side="right">
        <DrawerContent className="max-w-2xl">
          <DrawerTitle>Thread</DrawerTitle>
        </DrawerContent>
      </Drawer>,
    );
    expect(defaultRightDrawerHtml).toContain('data-side="right"');
    expect(defaultRightDrawerHtml).toContain("right-0");
    expect(defaultRightDrawerHtml).toContain("border-l");
    expect(defaultRightDrawerHtml).toContain("max-w-2xl");
    expect(defaultRightDrawerHtml).not.toContain("max-w-lg");

    const toastTokens = TOAST_REGION_CLASS.split(/\s+/);
    expect(toastTokens).toContain("w-[calc(100vw-2rem)]");
    expect(toastTokens).not.toContain("w-full");

    const layoutHtml = renderToStaticMarkup(
      <ShellFrame>
        <ShellSidebar>Sidebar</ShellSidebar>
        <ShellMain>
          <ShellHeader>Header</ShellHeader>
          <Tabs defaultValue="one">
            <TabsList aria-label="Sections">
              <TabsTab value="one">Section One</TabsTab>
            </TabsList>
            <TabsPanel value="one">Body</TabsPanel>
          </Tabs>
          <Dialog defaultOpen>
            <DialogContent>
              <DialogTitle>Modal</DialogTitle>
            </DialogContent>
          </Dialog>
          <AlertDialog defaultOpen>
            <AlertDialogContent>
              <AlertDialogTitle>Alert</AlertDialogTitle>
            </AlertDialogContent>
          </AlertDialog>
        </ShellMain>
      </ShellFrame>,
    );
    expect(layoutHtml).toContain("hidden md:flex");
    expect(layoutHtml).toContain("flex-wrap");
    expect(layoutHtml).toContain("max-w-full");
    expect(layoutHtml).toContain("overflow-x-auto");
    expect(layoutHtml).toContain("shrink-0");
    expect(layoutHtml).toContain("w-[calc(100vw-2rem)]");
    expect(layoutHtml).toContain("max-h-[calc(100dvh-2rem)]");
    expect(layoutHtml).toContain("overflow-y-auto");
  });

  test("[control:b03-shell-sidebar-modes] ShellFrame and ShellSidebar switch cleanly between expanded, minimized, and collapsed desktop modes", () => {
    const expandedHtml = renderToStaticMarkup(
      <ShellFrame sidebarMode="expanded">
        <ShellSidebar mode="expanded">Nav</ShellSidebar>
        <ShellMain>Body</ShellMain>
      </ShellFrame>,
    );
    expect(expandedHtml).toContain('data-sidebar-mode="expanded"');
    expect(expandedHtml).toContain(
      "md:grid-cols-[var(--nech-space-sidebar-width)_minmax(0,1fr)]",
    );

    const minimizedHtml = renderToStaticMarkup(
      <ShellFrame sidebarMode="minimized">
        <ShellSidebar mode="minimized">Rail</ShellSidebar>
        <ShellMain>Body</ShellMain>
      </ShellFrame>,
    );
    expect(minimizedHtml).toContain('data-sidebar-mode="minimized"');
    expect(minimizedHtml).toContain("md:grid-cols-[4rem_minmax(0,1fr)]");
    expect(minimizedHtml).toContain("md:w-16");

    const collapsedHtml = renderToStaticMarkup(
      <ShellFrame sidebarMode="collapsed">
        <ShellMain>Body</ShellMain>
      </ShellFrame>,
    );
    expect(collapsedHtml).toContain('data-sidebar-mode="collapsed"');
    expect(collapsedHtml).toContain("md:grid-cols-1");
    expect(collapsedHtml).not.toContain("md:grid-cols-[4rem_minmax(0,1fr)]");
    expect(collapsedHtml).not.toContain(
      "md:grid-cols-[var(--nech-space-sidebar-width)_minmax(0,1fr)]",
    );
  });

  test("[control:ui-scroll-region] ScrollRegion renders hydration-safe horizontal landmark markup on SSR regardless of ResizeObserver", () => {
    const html = renderToStaticMarkup(
      <ScrollRegion
        label="Wide table"
        data-testid="table-scroll"
        title="Table container"
        aria-describedby="table-help"
      >
        <table>
          <tbody>
            <tr>
              <td>Cell</td>
            </tr>
          </tbody>
        </table>
      </ScrollRegion>,
    );
    expect(html).toContain('data-slot="scroll-area"');
    expect(html).toContain('data-testid="table-scroll"');
    expect(html).toContain('title="Table container"');
    expect(html).toContain('aria-describedby="table-help"');
    expect(html).toContain('data-slot="scroll-area-viewport"');
    expect(html).not.toContain('data-slot="scroll-area-scrollbar"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Wide table"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("focus-visible:outline-offset-[-2px]");
    expect(html).not.toContain("focus-visible:outline-offset-2");
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("max-w-full");
    expect(html).toContain("Cell");

    const overrideProps = {
      label: "Wide table",
      role: "group",
      "aria-label": "Other",
      tabIndex: -1,
    };
    const hardenedHtml = renderToStaticMarkup(
      <ScrollRegion {...overrideProps}>
        <div>Content</div>
      </ScrollRegion>,
    );
    expect(hardenedHtml).toContain('data-slot="scroll-area-viewport"');
    expect(hardenedHtml).toContain('role="region"');
    expect(hardenedHtml).toContain('aria-label="Wide table"');
    expect(hardenedHtml).toContain('tabindex="0"');
    expect(hardenedHtml).not.toContain('role="group"');
    expect(hardenedHtml).not.toContain('aria-label="Other"');
    expect(hardenedHtml).not.toContain('tabindex="-1"');

    const prevWindowDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    );
    const prevObserverDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "ResizeObserver",
    );
    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "ResizeObserver", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const noObserverRegionHtml = renderToStaticMarkup(
        <ScrollRegion
          label="Wide table"
          data-testid="table-scroll"
          title="Table container"
          aria-describedby="table-help"
        >
          <table>
            <tbody>
              <tr>
                <td>Cell</td>
              </tr>
            </tbody>
          </table>
        </ScrollRegion>,
      );
      expect(noObserverRegionHtml).toBe(html);

      const fallbackAreaHtml = renderToStaticMarkup(
        <ScrollArea
          data-testid="feed-scroll"
          className="max-h-80 pr-2"
          title="Feed list"
          aria-describedby="feed-help"
          type="always"
          stickToEnd
        >
          <div>Feed message</div>
        </ScrollArea>,
      );
      expect(fallbackAreaHtml).toContain('data-slot="scroll-area"');
      expect(fallbackAreaHtml).toContain('data-testid="feed-scroll"');
      expect(fallbackAreaHtml).toContain('title="Feed list"');
      expect(fallbackAreaHtml).toContain('aria-describedby="feed-help"');
      expect(fallbackAreaHtml).not.toContain("stickToEnd");
      expect(fallbackAreaHtml).not.toContain('type="always"');
      expect(fallbackAreaHtml).toContain("flex-col");
      expect(fallbackAreaHtml).toContain("min-h-0");
      expect(fallbackAreaHtml).toContain('data-slot="scroll-area-viewport"');
      expect(fallbackAreaHtml).toContain('tabindex="0"');
      expect(fallbackAreaHtml).toContain("focus-visible:outline-offset-[-2px]");
      expect(fallbackAreaHtml).toContain("flex-auto");
      expect(fallbackAreaHtml).toContain("overflow-y-auto");
      expect(fallbackAreaHtml).toContain("Feed message");
      expect(fallbackAreaHtml).not.toContain(
        'data-slot="scroll-area-scrollbar"',
      );
    } finally {
      if (prevWindowDescriptor !== undefined) {
        Object.defineProperty(globalThis, "window", prevWindowDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
      if (prevObserverDescriptor !== undefined) {
        Object.defineProperty(
          globalThis,
          "ResizeObserver",
          prevObserverDescriptor,
        );
      } else {
        Reflect.deleteProperty(globalThis, "ResizeObserver");
      }
    }
  });

  test("[control:ui-copy-code-block] CopyCodeBlock renders label, language badge, copy button, code body, and polite live status", () => {
    const html = renderToStaticMarkup(
      <CopyCodeBlock
        label="Example snippet"
        language="typescript-react-language-server"
        code="const ok = true;"
        testId="snippet"
      />,
    );
    expect(html).toContain("Example snippet");
    expect(html).toContain("break-all");
    expect(html).toContain(">typescript-react-language-server<");
    expect(html).toMatch(
      /class="[^"]*\binline-block\b[^"]*\bmax-w-full\b[^"]*\bwhitespace-normal\b[^"]*\bbreak-all\b[^"]*">typescript-react-language-server</,
    );
    expect(html).not.toMatch(
      /class="[^"]*\bwhitespace-nowrap\b[^"]*">typescript-react-language-server</,
    );
    expect(html).toContain("const ok = true;");
    expect(html).toContain('aria-label="Copy Example snippet"');
    expect(html).toContain('data-testid="snippet-copy"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-testid="snippet-status"');
    expect(html.indexOf('data-testid="snippet-status"')).toBeLessThan(
      html.indexOf("<pre"),
    );
    expect(html).toMatch(
      /data-testid="snippet-status"[^>]*class="[^"]*\bwrap-anywhere\b/,
    );
  });
});
