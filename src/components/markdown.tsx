import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("prose-lite text-[15px] md:text-base", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Wide tables scroll inside their own box instead of widening the page.
          table: ({ node: _node, ...props }) => (
            <div className="my-4 max-w-full overflow-x-auto">
              <table {...props} />
            </div>
          ),
        }}
      >{children}</ReactMarkdown>
    </div>
  );
}
