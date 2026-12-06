import styles from "./agent-workspace.module.css";

export const crew = {
  rex:{name:"Rex",role:"Treasury coordinator",anchor:"agent-rex",sprite:"rex"},
  treasury:{name:"Treasury",role:"Payout rules",anchor:"treasury-agent-title",sprite:"treasury"},
  buyer:{name:"Basket buyer",role:"Trade worker",anchor:"buyer-review-title",sprite:"buyer"},
  delivery:{name:"Delivery tracker",role:"Cross-chain receipts",anchor:"agent-delivery",sprite:"delivery"},
} as const;

export type CrewMember = keyof typeof crew;
export const crewMembers = ["rex","treasury","buyer","delivery"] as const;

export type CrewTab = { id: string; label: string; anchor: string };
export const crewTabs: Record<CrewMember, readonly CrewTab[]> = {
  rex: [
    { id: "review", label: "Review & chat", anchor: "agent-rex" },
    { id: "settlement", label: "Settlement routes", anchor: "settlement-comparison" },
    { id: "prices", label: "Prices & risk", anchor: "agent-prices" },
  ],
  treasury: [
    { id: "payout", label: "Payout", anchor: "treasury-agent-title" },
    { id: "jars", label: "Managed jars", anchor: "managed-jars-title" },
    { id: "permissions", label: "Delivery permissions", anchor: "agent-permissions" },
  ],
  buyer: [],
  delivery: [],
};

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function AgentCrew({ selected, working, status, times }: {
  selected: CrewMember; working: boolean;
  status: Record<CrewMember, string>;
  times: Partial<Record<CrewMember, number>>;
}) {
  return <nav className={styles.crew} aria-label="Treasury crew">
    {crewMembers.map(member => {
      const info = crew[member];
      const workingNow = working && member === "rex";
      const time = times[member];
      return <a key={member} className={styles.crewItem} href={"#"+info.anchor} data-member={member}
        data-working={workingNow} aria-current={selected===member ? "page" : undefined}
        aria-label={`${info.name}, ${info.role}. ${status[member]}${time ? ", "+day.format(time) : ""}`}>
        <span className={styles.crest}>
          <img src={`/art/agents/${info.sprite}.webp`} alt="" width={72} height={72} className={styles.sprite} decoding="async"/>
          {workingNow && <i className={styles.working} aria-hidden="true"/>}
        </span>
        <span className={styles.crewText}>
          <strong>{info.name}</strong>
          <small>{status[member]}</small>
          {time !== undefined && <time dateTime={new Date(time).toISOString()}>{day.format(time)}</time>}
        </span>
      </a>;
    })}
  </nav>;
}
