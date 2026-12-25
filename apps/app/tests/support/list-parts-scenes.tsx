import {
  CompactButton,
  ColumnHeads,
  FilterChip,
  FilterLine,
  CompactInput,
  ListCells,
  ListGroup,
  ListLine,
  ListPage,
  ListPlot,
  ListRow,
  NoticeLine,
  PageBar,
  PageFact,
  PageFactFilter,
  PaneSection,
  ParticipantAvatar,
  QuestionAnswer,
  QuestionAnswerRow,
  SegmentedControl,
  SegmentedControlItem,
  SidePane,
  StateMark,
} from "@nech/ui";
import {
  ArrowRight,
  ChevronLeft,
  Filter,
  MoreHorizontal,
  Plus,
  X,
} from "lucide-react";
import * as React from "react";
import {
  ANSWERS,
  HOME_COLUMNS,
  WORK_COLUMNS,
  WORK_GROUPS,
  type WorkItem,
} from "./list-parts-items";

function Turn({ item }: { readonly item: WorkItem }): React.JSX.Element {
  return (
    <>
      {item.waits === true ? (
        <StateMark state="need" className="h-3 w-3" />
      ) : (
        <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0" />
      )}
      <span className="truncate font-medium text-ink">{item.turn}</span>
    </>
  );
}

function WorkRow({
  item,
  isCurrent,
  onOpen,
}: {
  readonly item: WorkItem;
  readonly isCurrent: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <ListRow
      id={item.id}
      title={item.title}
      link={<a href={`#${item.id}`} onClick={onOpen} />}
      state={item.waits === true ? "waits for you" : `waits for ${item.turn}`}
      description={`With ${item.other}. ${item.place}.`}
      lead={
        <ParticipantAvatar
          size="row"
          displayName={item.other === "You" ? item.turn : item.other}
          senderKind={item.provider === null ? "human" : "agent"}
          primaryProvider={item.provider}
        />
      }
      quietText={item.quietText}
      aside={item.aside}
      narrowNote={
        <>
          <Turn item={item} />
          <span className="truncate">{item.place}</span>
        </>
      }
      cells={
        <ListCells
          columns={WORK_COLUMNS}
          cells={{
            turn: <Turn item={item} />,
            other: <span className="truncate">{item.other}</span>,
            chat: <span className="truncate">{item.place}</span>,
            action:
              item.action === undefined ? null : (
                <CompactButton
                  variant={item.waits === true ? "attention" : "secondary"}
                >
                  {item.action}
                </CompactButton>
              ),
          }}
        />
      }
      age={item.age}
      isCurrent={isCurrent}
    />
  );
}

function Sign({
  name,
  provider,
}: {
  readonly name: string;
  readonly provider: string;
}): React.JSX.Element {
  return (
    <ParticipantAvatar
      size="sign"
      displayName={name}
      senderKind="agent"
      primaryProvider={provider}
    />
  );
}

function AnsweredGroup({
  plot,
  cells,
}: {
  readonly plot?: React.ReactNode;
  readonly cells?: React.ReactNode;
}): React.JSX.Element {
  return (
    <ListGroup
      title="Answered without you"
      fact={3}
      mark={<StateMark state="answered" />}
      plot={plot}
    >
      {ANSWERS.map(
        ({ id, source, askedProvider, answeredProvider, ...known }) => (
          <QuestionAnswerRow
            key={id}
            id={id}
            link={<a href={`#${id}`} />}
            {...known}
            askedSign={<Sign name={known.askedBy} provider={askedProvider} />}
            answeredSign={
              <Sign name={known.answeredBy} provider={answeredProvider} />
            }
            {...(cells === undefined
              ? { source: <a href="#source">{source}</a> }
              : { cells })}
            age="9 min"
          />
        ),
      )}
    </ListGroup>
  );
}

export const MANY_CHIPS = [
  "#office",
  "Waits for Maya Ortiz",
  "Asked by Claude, Dana Reed",
];

const FOOT_BUTTONS = {
  none: [],
  two: ["Accept result", "Decline"],
  many: [
    "Accept result",
    "Ask Maximiliane Oberhauser for a change",
    "Pass it on to Dana Reed",
  ],
} as const;

const PANE_STATES = {
  none: "Needs input",
  two: "Needs input",
  many: "Waits for the answer of Maximiliane Oberhauser since yesterday morning",
} as const satisfies Record<keyof typeof FOOT_BUTTONS, string>;

function OpenItem({
  foot,
  onClose,
}: {
  readonly foot: keyof typeof FOOT_BUTTONS;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <SidePane
      kind="Request"
      title="Insurance for the workshop"
      mark={<StateMark state="need" />}
      state={PANE_STATES[foot]}
      back={
        <CompactButton variant="ghost" onClick={onClose}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          Back
        </CompactButton>
      }
      actions={
        <CompactButton
          variant="ghost"
          size="bar-icon"
          aria-label="More actions"
        >
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </CompactButton>
      }
      close={
        <CompactButton
          variant="ghost"
          size="bar-icon"
          aria-label="Close"
          onClick={onClose}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </CompactButton>
      }
      facts={
        <>
          <span>You</span>
          <span>Claude</span>
          <span>#office</span>
          <span>2 h</span>
        </>
      }
      foot={
        <>
          {FOOT_BUTTONS[foot].map((word, index) => (
            <CompactButton
              key={word}
              size="form"
              variant={index === 0 ? "primary" : "danger-line"}
            >
              {word}
            </CompactButton>
          ))}
        </>
      }
    >
      <PaneSection title="The task">
        <p>
          Our contract ends on 31 January. Find two offers and compare them with
          https://drive.example.com/prices/2027/workshop-insurance-with-the-storage-room-and-the-yard.pdf
        </p>
      </PaneSection>
      <PaneSection title="Answers" fact={2}>
        <QuestionAnswer
          question="How large is the floor of the workshop, with the store room and without the yard?"
          answer={
            <>
              <p>240 square metres.</p>
              <ul>
                <li>200 for the workshop</li>
                <li>40 for the store room</li>
              </ul>
            </>
          }
          askedBy="Claude"
          answeredBy="You"
          source={<a href="#plan">floor plan</a>}
          age="16 h"
        />
        <QuestionAnswer
          question="Is there an alarm?"
          emptyText="No answer yet"
          askedBy="Claude"
          age="2 h"
        />
      </PaneSection>
    </SidePane>
  );
}

export interface WorkSceneProps {
  readonly isPaneOpen: boolean;
  readonly notice: string;
  readonly chips: readonly string[];
  readonly foot: keyof typeof FOOT_BUTTONS;
}

export function WorkScene({
  isPaneOpen: startsOpen,
  notice,
  chips: startChips,
  foot,
}: WorkSceneProps): React.JSX.Element {
  const [isPaneOpen, setIsPaneOpen] = React.useState(startsOpen);
  const [chips, setChips] = React.useState(startChips);
  const [isFree, setIsFree] = React.useState(true);
  const [isDoneOpen, setIsDoneOpen] = React.useState(false);
  return (
    <ListPage
      bar={
        <PageBar
          title="Work"
          facts={
            <>
              <PageFactFilter
                value={1}
                label="needs you"
                isActive={false}
                onPress={() => undefined}
              />
              <PageFactFilter
                value={3}
                label="free to take"
                isActive={isFree}
                onPress={() => setIsFree(!isFree)}
              />
              <PageFact value={34} label="requests between people and AIs" />
            </>
          }
          actions={
            <>
              <CompactButton variant="secondary">
                <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                New request
              </CompactButton>
              <CompactButton variant="ghost" size="bar-icon" aria-label="More">
                <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
              </CompactButton>
            </>
          }
          narrowActions={
            <>
              <CompactButton
                variant="ghost"
                size="bar-icon"
                aria-label="Filter"
              >
                <Filter aria-hidden="true" className="h-5 w-5" />
              </CompactButton>
              <CompactButton
                variant="ghost"
                size="bar-icon"
                aria-label="New request"
              >
                <Plus aria-hidden="true" className="h-5 w-5" />
              </CompactButton>
            </>
          }
        />
      }
      filterLine={
        <FilterLine
          switcher={
            <SegmentedControl
              density="bar"
              aria-label="Form of the list"
              defaultValue="list"
            >
              <SegmentedControlItem value="list">List</SegmentedControlItem>
              <SegmentedControlItem value="board">Board</SegmentedControlItem>
            </SegmentedControl>
          }
          search={<CompactInput type="search" aria-label="Find a task" />}
          filter={
            <CompactButton variant="ghost">
              <Filter aria-hidden="true" className="h-3.5 w-3.5" />
              Filter
            </CompactButton>
          }
          chips={chips.map((chip) => (
            <FilterChip
              key={chip}
              label={chip}
              removeLabel={`Remove the filter ${chip}`}
              onRemove={() => setChips(chips.filter((other) => other !== chip))}
            />
          ))}
          columns={<ColumnHeads columns={WORK_COLUMNS} age="Changed" />}
        />
      }
      pane={
        isPaneOpen && (
          <OpenItem foot={foot} onClose={() => setIsPaneOpen(false)} />
        )
      }
      notice={
        <NoticeLine
          text={notice}
          action={<CompactButton variant="inverse">Show</CompactButton>}
        />
      }
    >
      {WORK_GROUPS.map((group) => (
        <ListGroup
          key={group.title}
          title={group.title}
          fact={group.items.length}
          mark={<StateMark state={group.mark} />}
          after={
            group.title === "Not started" ? (
              <ListLine
                action={
                  <CompactButton variant="ghost">Show 7 more</CompactButton>
                }
              />
            ) : null
          }
        >
          {group.items.map((item) => (
            <WorkRow
              key={item.id}
              item={item}
              isCurrent={isPaneOpen && item.id === "insurance"}
              onOpen={() => setIsPaneOpen(true)}
            />
          ))}
        </ListGroup>
      ))}
      <ListGroup
        title="Done"
        fact={41}
        mark={<StateMark state="done" />}
        fold={{
          isOpen: isDoneOpen,
          onOpenChange: setIsDoneOpen,
          openWord: "Show",
          closeWord: "Hide",
        }}
      >
        {Array.from({ length: 41 }, (_, index) => (
          <ListRow
            key={index}
            id={`done-${index}`}
            title={`Thank customer ${index + 1}`}
            link={<a href={`#done-${index}`} />}
            age="8 h"
            isQuiet
          />
        ))}
      </ListGroup>
      <AnsweredGroup />
    </ListPage>
  );
}

export function AnswersScene(): React.JSX.Element {
  return (
    <ListPage
      bar={
        <PageBar
          title="Questions about the order of Harbour Cabinets"
          back={
            <CompactButton variant="ghost">
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              Back
            </CompactButton>
          }
          facts={
            <>
              <PageFact value={3} label="answered" />
              <PageFact
                value={1}
                label="waits for Maya Ortiz since yesterday"
              />
            </>
          }
          narrowActions={
            <>
              <CompactButton
                variant="ghost"
                size="bar-icon"
                aria-label="Filter"
              >
                <Filter aria-hidden="true" className="h-5 w-5" />
              </CompactButton>
              <CompactButton variant="ghost" size="bar-icon" aria-label="Ask">
                <Plus aria-hidden="true" className="h-5 w-5" />
              </CompactButton>
            </>
          }
        />
      }
    >
      <AnsweredGroup />
    </ListPage>
  );
}

export function HomeScene(): React.JSX.Element {
  const hours = (
    <ListPlot columns={HOME_COLUMNS}>
      <i data-band="plot" className="w-px bg-ink" />
    </ListPlot>
  );
  const point = <i data-band="row" className="w-1 bg-state-moving" />;
  return (
    <ListPage
      bar={<PageBar title="Home" facts={<PageFact label="Since 18:05" />} />}
      filterLine={
        <FilterLine
          columns={
            <ColumnHeads
              columns={HOME_COLUMNS}
              age="Last report"
              plot={<i data-band="head" className="w-px bg-ink" />}
            />
          }
        />
      }
      plot={hours}
    >
      <ListGroup
        title="Needs you"
        fact="Nothing waits"
        mark={<StateMark state="clear" />}
        plot={hours}
      />
      <AnsweredGroup
        plot={hours}
        cells={<ListCells columns={HOME_COLUMNS} cells={{ band: point }} />}
      />
      <ListGroup
        title="Finished"
        fact={1}
        mark={<StateMark state="done" />}
        plot={hours}
      >
        <ListRow
          id="shop"
          title="Shop version 2.4"
          link={<a href="#shop" />}
          note="live since 01:48"
          cells={
            <ListCells
              columns={HOME_COLUMNS}
              cells={{
                band: point,
                action: (
                  <CompactButton variant="attention">Check</CompactButton>
                ),
              }}
            />
          }
          age="7 h"
          isQuiet
        />
      </ListGroup>
    </ListPage>
  );
}
