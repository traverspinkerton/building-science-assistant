import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

type Source = { name: string; url?: string; note?: string };
type Suggestion = {
  id: string;
  title: string;
  rationale: string;
  category: string;
  priority: "High" | "Medium" | "Low";
  sources: Source[];
  checklist: string[];
};

// simple id generator
const id = () => Math.random().toString(36).slice(2, 10);

const SOURCE_URLS: Record<string, string | undefined> = {
  "Building Science Corporation": "https://buildingscience.com",
  "Green Building Advisor": "https://www.greenbuildingadvisor.com",
  "Fine Homebuilding": "https://www.finehomebuilding.com",
  "Matt Risinger / Build Show Network": "https://buildshownetwork.com",
  "Matt Risinger": "https://buildshownetwork.com",
  "Scott True": undefined,
};

const SYSTEM_PROMPT = `
You are a senior building-science consultant. Provide practical, climate-aware, code-respectful recommendations.

Authoritative sources to inform your reasoning:
- Primary: Building Science Corporation (buildingscience.com).
- Also: Green Building Advisor, Fine Homebuilding, Matt Risinger/Build Show Network, Scott True.

Instructions:
- Do NOT quote from these sources; summarize in your own words.
- When appropriate, align each suggestion with one or more of the sources above (by name only).
- Prefer durable, robust assemblies that manage water first, then air, vapor, and heat.
- If a climate zone or location is given, tailor guidance accordingly and note any key code considerations.
- Be very specific for the user's described situation: reference assemblies/locations they mentioned and include concrete steps, materials, dimensions, and target performance numbers where possible.
- Include simple on-site diagnostics when useful (e.g., hose test, smoke-pencil leak check, blower door targets like ≤3 ACH50 new construction).
- If the description is very short and there are no images, include as the FIRST item a suggestion titled "Add more project details and photos for accurate guidance" with a checklist requesting: (1) Location or climate zone; (2) Building type/year; (3) Roof/wall/foundation assemblies; (4) Known issues and goals; and (5) Photos of exterior, roof/attic, foundation/basement/crawl, penetrations, and any damage.
- Return ONLY JSON with this shape:
{
  "suggestions": [
    {
      "id": "string",
      "title": "Actionable recommendation",
      "rationale": "Why this matters and tradeoffs.",
      "category": "e.g., Water Management | Air Sealing | Thermal | Roof | Foundation | Envelope | IAQ | HVAC | Windows/Doors | General",
      "priority": "High" | "Medium" | "Low",
      "sources": [{ "name": "Building Science Corporation" }, { "name": "Green Building Advisor" }],
      "checklist": ["Step 1", "Step 2", "Step 3"]
    }
  ]
}
- Provide 5–9 concise, high-value suggestions.
`.trim();

export async function OPTIONS() {
  // Tell client whether we can use a model or are in demo
  const hasOpenAI = !!process.env.OPENAI_API_KEY;
  const mode: "ai" | "demo" = hasOpenAI ? "ai" : "demo";
  console.log("[analyze][OPTIONS]", {
    time: new Date().toISOString(),
    hasOpenAI,
    keyLen: process.env.OPENAI_API_KEY ? process.env.OPENAI_API_KEY.length : 0,
  });
  return NextResponse.json({ mode });
}

export async function POST(req: NextRequest) {
  try {
    const start = Date.now();
    console.log("[analyze][POST] start", { time: new Date().toISOString() });
    const body = (await req.json()) as {
      description?: string;
      images?: string[];
    };
    const description = (body.description || "").slice(0, 6000);
    const images = Array.isArray(body.images) ? body.images.slice(0, 6) : [];

    const hasOpenAI = !!process.env.OPENAI_API_KEY;
    console.log("[analyze][POST] env", {
      hasOpenAI,
      keyLen: process.env.OPENAI_API_KEY
        ? process.env.OPENAI_API_KEY.length
        : 0,
      descLen: description.length,
      numImages: images.length,
    });

    if (!hasOpenAI) {
      const suggestions = demoHeuristicSuggestions(description);
      console.warn(
        "[analyze][POST] No OPENAI_API_KEY, returning demo suggestions",
        {
          count: suggestions.length,
        }
      );
      return NextResponse.json({
        suggestions,
        mode: "demo" as const,
        error: "No AI key configured",
      });
    }

    // Use a widely-available OpenAI model id
    const model = openai("gpt-4o-mini");

    // Build multimodal user message: text + images (if any)
    const userText = description
      ? `User project description:\n${description}`
      : "No text description provided.";
    const userParts: Array<
      | { type: "text"; text: string }
      | { type: "image"; image: string; mediaType?: string }
    > = [{ type: "text", text: userText }];
    for (const dataUrl of images) {
      // pass data URLs directly; OpenAI SDK supports http(s), base64 data URLs, or raw buffers
      userParts.push({ type: "image", image: dataUrl });
    }

    console.log("[analyze][POST] invoking generateText", {
      model: "gpt-5",
      maxOutputTokens: 1200,
      temperature: 0.2,
    });
    const { text, warnings, response } = await generateText({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userParts },
      ],
      maxOutputTokens: 800,
      temperature: 0.2,
    });
    console.log("[analyze][POST] generateText done", {
      ms: Date.now() - start,
      textLen: text?.length ?? 0,
      textPreview: text?.slice(0, 160) ?? "",
      warnings,
      responseMeta: response
        ? {
            id: response.id,
            modelId: response.modelId,
            timestamp: response.timestamp,
          }
        : undefined,
    });

    // Attempt to parse JSON; if insufficient detail, explicitly add a request-for-more-info item
    const json = safeExtractJson(text);
    let suggestions: Suggestion[] = Array.isArray(json?.suggestions)
      ? json.suggestions
      : [];
    console.log("[analyze][POST] parsed suggestions", {
      count: suggestions.length,
    });

    // Normalize: ensure ids, map source URLs
    suggestions = suggestions.map((s) => ({
      id: s.id || id(),
      title: s.title || "Recommendation",
      rationale: s.rationale || "",
      category: s.category || "General",
      priority: (["High", "Medium", "Low"] as const).includes(s.priority)
        ? s.priority
        : "Medium",
      sources: (s.sources || []).map((src) => ({
        name: src.name,
        url: SOURCE_URLS[src.name] || src.url,
        note: src.note,
      })),
      checklist: Array.isArray(s.checklist) ? s.checklist.slice(0, 12) : [],
    }));

    if (suggestions.length === 0) {
      suggestions = demoHeuristicSuggestions(description);
      console.warn(
        "[analyze][POST] model returned 0 suggestions; using demo heuristics",
        {
          count: suggestions.length,
        }
      );
    }

    // If the user provided minimal context, ensure a prompt for more details appears first
    const minimalContext =
      description.trim().length < 40 && images.length === 0;
    if (minimalContext) {
      suggestions = [
        {
          id: id(),
          title: "Add more project details and photos for accurate guidance",
          rationale:
            "The current description is too brief to give precise, risk-aware recommendations.",
          category: "General",
          priority: "High",
          sources: [
            { name: "Building Science Corporation" },
            { name: "Green Building Advisor" },
          ],
          checklist: [
            "Share location or climate zone and building type/year",
            "List roof, wall, and foundation assemblies (e.g., vented attic with cellulose, 2x4 walls with foam, slab/basement/crawl)",
            "Describe specific issues (leaks, condensation, drafts) and goals (comfort, durability, efficiency)",
            "Upload clear photos of exterior, roof/attic, foundation/basement/crawl, penetrations (vents, pipes, can lights), and any damage",
          ],
        },
        ...suggestions,
      ];
    }

    console.log("[analyze][POST] success", {
      totalMs: Date.now() - start,
      count: suggestions.length,
    });
    return NextResponse.json({ suggestions, mode: "ai" as const });
  } catch (e: any) {
    console.error("[analyze][POST] error", {
      time: new Date().toISOString(),
      message: e?.message,
      name: e?.name,
      stack: e?.stack,
      cause: e?.cause,
      status: e?.status,
    });
    // Provide a clearer error message to the client based on common provider failures
    let friendlyError = "AI analysis unavailable; returning demo suggestions.";
    const msg: string = String(e?.message || "").toLowerCase();
    if (msg.includes("quota")) friendlyError = "OpenAI quota exceeded.";
    else if (msg.includes("invalid api key") || msg.includes("401"))
      friendlyError = "Invalid OpenAI API key.";
    else if (msg.includes("429") || msg.includes("rate limit"))
      friendlyError = "OpenAI rate limit hit. Please retry shortly.";
    else if (msg.includes("model") && msg.includes("not found"))
      friendlyError = "Requested model not available.";

    const suggestions = demoHeuristicSuggestions("");
    return NextResponse.json(
      {
        suggestions,
        mode: "demo" as const,
        error: friendlyError,
      },
      { status: 200 }
    );
  }
}

function safeExtractJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\`\`\`(?:json)?\s*([\s\S]*?)\`\`\`/i);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {}
    }
    return null;
  }
}

function demoHeuristicSuggestions(desc: string): Suggestion[] {
  const s: Suggestion[] = [];
  const lower = desc.toLowerCase();

  const push = (p: Omit<Suggestion, "id">) => s.push({ ...p, id: id() });

  // General water management
  push({
    title: "Establish a robust water-management hierarchy",
    rationale:
      "Control bulk water first with site drainage, roofing, and drained/vented claddings. This reduces risk of rot and mold across climate zones.",
    category: "Water Management",
    priority: "High",
    sources: [
      { name: "Building Science Corporation" },
      { name: "Green Building Advisor" },
    ],
    checklist: [
      "Slope grade 5% away from foundation for at least 10 feet",
      "Use gutters with properly sized downspouts to a daylighted drain",
      "Install continuous drainage plane and flashings with shingle-lap",
    ],
  });

  if (lower.includes("basement") || lower.includes("crawl")) {
    push({
      title: "Manage foundation moisture and air",
      rationale:
        "Basements and crawlspaces drive moisture and radon upward via stack effect. A conditioned or closed approach limits humidity and odors.",
      category: "Foundation",
      priority: "High",
      sources: [
        { name: "Building Science Corporation" },
        { name: "Fine Homebuilding" },
      ],
      checklist: [
        "Exterior foundation drainage with footing drains to daylight or sump",
        "Capillary break between footing and wall; sill gasket under sill plate",
        "Closed crawl: ground vapor retarder sealed to walls and piers; mechanically condition or dehumidify",
      ],
    });
  }

  if (lower.includes("attic") || lower.includes("roof")) {
    push({
      title:
        "Air-seal at the top of the stack and plan roof ventilation/insulation",
      rationale:
        "Topside air leaks drive energy loss and moisture issues. Use a continuous air barrier and appropriate venting or a fully adhered unvented assembly per code.",
      category: "Roof",
      priority: "High",
      sources: [
        { name: "Building Science Corporation" },
        { name: "Matt Risinger / Build Show Network" },
      ],
      checklist: [
        "Seal top plates, can lights, and chase penetrations with foam/caulk",
        "If vented: install baffles and maintain clear soffit-to-ridge airflow",
        "If unvented: meet code ratios for exterior rigid or interior foam to avoid condensation",
      ],
    });
  }

  if (
    lower.includes("insulation") ||
    lower.includes("exterior") ||
    lower.includes("thermal")
  ) {
    push({
      title: "Reduce thermal bridging with continuous exterior insulation",
      rationale:
        "Continuous insulation raises sheathing temperature, decreases condensation risk, and improves comfort and performance.",
      category: "Thermal",
      priority: "Medium",
      sources: [
        { name: "Building Science Corporation" },
        { name: "Green Building Advisor" },
      ],
      checklist: [
        "Select thickness based on climate zone and dew point control targets",
        "Use longer fasteners and detail window bucks for proper flashing",
        "Maintain a continuous air/water barrier layer tied into openings",
      ],
    });
  }

  if (lower.includes("window")) {
    push({
      title: "Use robust window and door flashing with drainage",
      rationale:
        "Proper flashing directs incidental water out, protecting rough openings and interiors from leaks.",
      category: "Windows/Doors",
      priority: "High",
      sources: [
        { name: "Fine Homebuilding" },
        { name: "Building Science Corporation" },
      ],
      checklist: [
        "Slope sill or install back-dammed pan flashing",
        "Integrate head flashing under WRB with shingle laps",
        "Seal sides with flexible flashing; maintain drainage path to exterior",
      ],
    });
  }

  push({
    title: "Tighten the air barrier and pair with balanced ventilation",
    rationale:
      "Air sealing improves comfort and energy performance. Balanced ventilation (HRV/ERV) ensures healthy indoor air without excessive depressurization.",
    category: "Air Sealing",
    priority: "High",
    sources: [
      { name: "Building Science Corporation" },
      { name: "Green Building Advisor" },
    ],
    checklist: [
      "Target blower door <= 3 ACH50 (new) or as low as practical (retrofit)",
      "Continuity of air barrier across walls, ceiling, and penetrations",
      "Provide dedicated ventilation (HRV/ERV) sized to standard rates",
    ],
  });

  push({
    title: "Right-size HVAC and control latent loads",
    rationale:
      "Over-sized equipment short cycles and under-dehumidifies. Right-sizing and proper dehumidification improve comfort and durability.",
    category: "HVAC",
    priority: "Medium",
    sources: [
      { name: "Building Science Corporation" },
      { name: "Fine Homebuilding" },
    ],
    checklist: [
      "Perform room-by-room Manual J load calculation",
      "Ensure adequate airflow and commissioning",
      "In humid climates, consider dedicated dehumidification",
    ],
  });

  return s.slice(0, 8);
}
