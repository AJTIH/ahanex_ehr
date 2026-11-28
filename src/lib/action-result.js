import { toActionErrorMessage } from "@/lib/errors";

// Next.js hides the text of anything a Server Action throws once the app is built for production
// ("Minified React error #441"). Expected failures (validation, business rules) are therefore
// returned as data by the action and turned back into an ordinary Error on the client, where the
// message is kept. Unexpected failures still throw (toActionErrorMessage rethrows them).

const ACTION_ERROR_KEY = "__actionError";

// Server side — call from an action's catch block: `return actionError(error);`
export function actionError(error) {
  return { [ACTION_ERROR_KEY]: toActionErrorMessage(error) };
}

export function isActionError(value) {
  return Boolean(value) && typeof value === "object" && ACTION_ERROR_KEY in value;
}

// Client side — wrap a Server Action call: `await unwrapAction(createXAction(data))`.
// Returns the action's result, or throws an Error carrying the server's message.
export async function unwrapAction(promise) {
  const result = await promise;
  if (isActionError(result)) throw new Error(result[ACTION_ERROR_KEY]);
  return result;
}
