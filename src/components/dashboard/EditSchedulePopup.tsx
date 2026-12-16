import React from "react";
import BaseInput from "../BaseInput";
import BaseButton from "../BaseButton";
import updateIfNotBelow from "../../lib/updateIfNotBelow";

type Props = {
  id: number;
  name: string;
  cron: string;
  repository: string;
  keepLast: number;
  accessTokenId: number | null;
  closeEdit: () => void;
};

export default function EditSchedulePopup(props: Props) {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [success, setSuccess] = React.useState(false);
  const [name, setName] = React.useState(props.name);
  const [repository, setRepository] = React.useState(props.repository);
  const [accessTokenId, setAccessTokenId] = React.useState(
    props.accessTokenId === null ? "" : String(props.accessTokenId)
  );
  const [availableAccessTokens, setAvailableAccessTokens] = React.useState<
    { id: number; name: string }[]
  >([]);

  const extractedCronParams = extractCronParameters(props.cron);
  const [every, setEvery] = React.useState(extractedCronParams.every);
  const [timespan, setTimespan] = React.useState(extractedCronParams.timespan);
  const [keepLast, setKeepLast] = React.useState(props.keepLast);

  React.useEffect(() => {
    fetch("/api/access-tokens")
      .then((res) => (res.ok ? res.json() : []))
      .then((tokens) => {
        setAvailableAccessTokens(Array.isArray(tokens) ? tokens : []);
      })
      .catch(() => setAvailableAccessTokens([]));
  }, []);

  function extractCronParameters(cronExpression: string) {
    const parts = cronExpression.split(" ");

    if (parts.length !== 5) {
      throw new Error("Invalid cron expression");
    }

    if (parts[0].includes("/")) {
      return { every: parseInt(parts[0].split("/")[1]), timespan: "minutes" };
    } else if (parts[1].includes("/")) {
      return { every: parseInt(parts[1].split("/")[1]), timespan: "hours" };
    } else if (parts[2].includes("/")) {
      return { every: parseInt(parts[2].split("/")[1]), timespan: "days" };
    } else {
      throw new Error("Unable to determine timespan from cron expression");
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");

    const formData = new FormData(e.currentTarget);
    const name = formData.get("name") as string;
    const repository = formData.get("repository") as string;
    const every = parseInt(formData.get("every") as string);
    const timespan = formData.get("timespan") as string;
    const accessTokenId = formData.get("access-token") as string | null;
    const keepLast = parseInt(formData.get("keep-last") as string);

    setLoading(true);
    fetch(`/api/schedules/${props.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        repository,
        every,
        timespan,
        accessTokenId,
        keepLast,
      }),
    })
      .then((res) => {
        if (res.ok) {
          return res.json();
        } else {
          res.text().then((errorMessage) => setError(errorMessage));
        }
      })
      .then((data) => {
        setLoading(false);
        if (!data) return;
        setSuccess(true);
      });
  }

  return (
    <div
      id="edit-schedule"
      className="p-4 fixed w-full h-full top-0 left-0 bg-black bg-opacity-50 grid place-content-center z-50"
    >
      <form
        onSubmit={handleSubmit}
        action="submit"
        className={`${success && "hidden"} rounded-lg bg-black border border-border-200 md:w-96`}
      >
        <h2 className="text-2xl font-medium p-4">Edit schedule</h2>
        <div className="bg-bg-200 p-4 border-y border-border-200">
          <div className="flex flex-col gap-6">
            <BaseInput
              type="text"
              label="Name"
              placeholder="Enter schedule name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <BaseInput
              type="url"
              label="Repository link"
              placeholder="https://github.com/exampleuser/examplerepo.git"
              name="repository"
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
              required
            />
            {props.accessTokenId !== null && (
              <div>
                <label htmlFor="edit-access-token" className="text-secondary">
                  Access token
                </label>
                <select
                  id="edit-access-token"
                  name="access-token"
                  value={accessTokenId}
                  onChange={(e) => setAccessTokenId(e.target.value)}
                  className="mt-2 outline-none w-full rounded-lg bg-bg-300 border-2 border-border-200 py-3 px-4 text-secondary focus:border-border-100 transition-colors"
                >
                  {!availableAccessTokens.some(
                    (token) => String(token.id) === String(props.accessTokenId)
                  ) && (
                    <option value={String(props.accessTokenId)}>
                      {availableAccessTokens.length === 0
                        ? "Loading access tokens..."
                        : "Current token unavailable"}
                    </option>
                  )}
                  {availableAccessTokens.map((token) => (
                    <option key={token.id} value={token.id}>
                      {token.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="text-secondary">Backup routine</label>
              <div className="flex flex-col gap-2 mt-2 sm:flex-row sm:items-center ">
                <div className="rounded-lg bg-bg-300 border-2 border-border-200 text-center py-3 px-4 text-secondary cursor-not-allowed">
                  Every
                </div>
                <div className="w-fit">
                  <BaseInput
                    type="number"
                    value={every}
                    name="every"
                    onChange={(e) => updateIfNotBelow(e, setEvery)}
                    width="sm:w-24"
                    required
                  />
                </div>
                <select
                  name="timespan"
                  className="outline-none w-full rounded-lg bg-bg-300 border-2 border-border-200 text-center py-3 px-4 text-secondary focus:border-border-100 transition-colors"
                  value={timespan}
                  onChange={(e) => setTimespan(e.target.value)}
                >
                  <option value="minutes">
                    Minute{every === 0 || every > 1 ? "s" : ""}
                  </option>
                  <option value="hours">
                    Hour{every === 0 || every > 1 ? "s" : ""}
                  </option>
                  <option value="days">
                    Day{every === 0 || every > 1 ? "s" : ""}
                  </option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-secondary">Settings</label>
              <div className="flex flex-col gap-2 mt-2 sm:flex-row sm:items-center ">
                <div className="shrink-0 rounded-lg bg-bg-300 border-2 border-border-200 text-center py-3 px-4 text-secondary cursor-not-allowed">
                  Keep last
                </div>
                <div className="w-fit">
                  <BaseInput
                    type="number"
                    value={keepLast}
                    name="keep-last"
                    onChange={(e) => updateIfNotBelow(e, setKeepLast)}
                    required
                  />
                </div>
                <div className="rounded-lg bg-bg-300 border-2 border-border-200 text-center py-3 px-4 text-secondary cursor-not-allowed">
                  backup{keepLast === 0 || keepLast > 1 ? "s" : ""}
                </div>
              </div>
              {error && <p className="text-red text-center mt-4">{error}</p>}
            </div>
          </div>
        </div>
        <div className="p-4 flex items-center justify-between">
          <BaseButton
            id="cancel-edit"
            type="secondary"
            buttonType="reset"
            onClick={props.closeEdit}
          >
            Cancel
          </BaseButton>
          <BaseButton buttonType="submit">
            <div className="flex items-center gap-2">
              {loading && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  height="24px"
                  viewBox="0 -960 960 960"
                  width="24px"
                  fill="#e8eaed"
                  className="animate-spin"
                >
                  <path d="M480-80q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-155.5t86-127Q252-817 325-848.5T480-880q17 0 28.5 11.5T520-840q0 17-11.5 28.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160q133 0 226.5-93.5T800-480q0-17 11.5-28.5T840-520q17 0 28.5 11.5T880-480q0 82-31.5 155t-86 127.5q-54.5 54.5-127 86T480-80Z" />
                </svg>
              )}
              <span>Save</span>
            </div>
          </BaseButton>
        </div>
      </form>
      <div
        className={`${!success && "hidden"} rounded-lg bg-black border border-border-200`}
      >
        <h2 className="text-2xl font-medium p-4">Schedule edited</h2>
        <div className="bg-bg-200 p-4 border-t border-border-200">
          <p className="text-secondary mb-4">
            Your schedule has been edited successfully.
          </p>
          <BaseButton fullWidth id="close-edit" onClick={props.closeEdit}>
            Close
          </BaseButton>
        </div>
      </div>
    </div>
  );
}
