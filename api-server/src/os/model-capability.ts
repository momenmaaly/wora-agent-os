/**
 * Which models can hold a conversation at all.
 *
 * Provider model-list APIs return everything an account can call, including
 * safety classifiers, embeddings, rerankers and speech models. A classifier is
 * cheap and always present, so any selection that sorts on price or takes the
 * first verified row can pick one as the planner or the patch author - a model
 * that cannot hold a conversation at all, failing in a way that looks like the
 * provider being broken.
 *
 * This is a filter on names, not a claim about quality: it says what a model is
 * for, never how good it is at it.
 */
const NOT_CHAT = [
  /prompt-?guard/u, /guard/u, /classifier/u, /moderation/u, /safety/u,
  /embed/u, /rerank/u, /whisper/u, /transcri/u, /speech/u, /\btts\b/u, /text-to-speech/u,
  /dall-e/u, /stable-diffusion/u, /image-gen/u, /upscal/u,
];

export function isChatCapableModel(model: string): boolean {
  const name = model.toLowerCase();
  if (!name.trim()) return false;
  return !NOT_CHAT.some((pattern) => pattern.test(name));
}
