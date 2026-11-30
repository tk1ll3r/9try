const address = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]}'"])/;

/** Words a person wrote, with the web addresses in them as links that open outside the app. */
export const Linkified = ({ text }: { text: string }) => {
  if (!text || (!text.includes("http://") && !text.includes("https://"))) return text;
  return <>{text.split(address).map((part, index) => index % 2
    ? <a key={index} href={part} target="_blank" rel="noreferrer noopener" className="break-all underline">{part}</a> : part)}</>;
};
