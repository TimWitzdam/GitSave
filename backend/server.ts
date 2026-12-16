import express from "express";
import prisma from "../prisma/client";
import { execFile } from "child_process";
import cron from "node-cron";
import fs from "fs";
import { authenticateJWT } from "./middlewares/authenticateJWT";
import { userExistCheck } from "./middlewares/userExistCheck";
import { sanitize } from "./lib/sanatize";
import Logger from "./lib/logger";
import { PORT, GIT_TIMEOUT } from "./configs/app.config";
import apiRouter from "./routes/index.route";
import { ConfigService } from "./services/config.service";
import { CronJob } from "./types/CronJob";
import { EncryptionService } from "./services/encryption.service";

const logger = new Logger("server");
logger.info("Server starting");

const app = express();
let cronJobs: CronJob[] = [];
app.use(express.json());

async function prepareDatabase() {
  async function createAppConfig(key: string, value: string, dataType: string) {
    try {
      await prisma.appConfig.findFirstOrThrow({
        where: { key },
      });
    } catch (error) {
      await prisma.appConfig.create({
        data: {
          key,
          value,
          dataType,
        },
      });
    }
  }

  await createAppConfig("default_location", "local_folder", "string");
  await createAppConfig("smb_address", "", "string");
  await createAppConfig("smb_location", "", "string");
  await createAppConfig("smb_username", "", "string");
  await createAppConfig("smb_password", "", "string");
}

app.use("/api", apiRouter);

interface backupHistoryEntry {
  backupJobId: number;
  success: boolean;
  message?: string;
}

class BackupCommandError extends Error {
  constructor(
    readonly stderr: string,
    readonly code: number | string | undefined,
    readonly signal: NodeJS.Signals | null | undefined,
    readonly timedOut = false
  ) {
    super(timedOut ? "Command timed out" : "Command failed");
  }
}

function runCommand(
  file: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv },
  timeoutMs?: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: NodeJS.Timeout | undefined;
    const child = execFile(file, args, options, (error, _stdout, stderr) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);

      if (error) {
        reject(
          new BackupCommandError(stderr, error.code, error.signal, false)
        );
      } else {
        resolve();
      }
    });

    if (!settled && timeoutMs !== undefined) {
      timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(
          new BackupCommandError("", "ETIMEDOUT", "SIGTERM", true)
        );
        child.kill();
      }, timeoutMs);
    }
  });
}

function redactLogOutput(output: string) {
  return output
    .replace(/(https?:\/\/)[^\s/'"]+@/gi, "$1[REDACTED]@")
    .replace(/(--password\s+)\S+/gi, "$1[REDACTED]");
}

function getFailureDetails(error: unknown) {
  if (error instanceof BackupCommandError) {
    const details = [];
    if (error.timedOut) {
      details.push("process timed out");
    } else if (error.code !== undefined) {
      details.push(`exit code ${error.code}`);
    }
    if (error.signal) details.push(`signal ${error.signal}`);
    const stderr = redactLogOutput(error.stderr.trim());
    if (stderr) details.push(stderr);
    return details.join(": ");
  }

  if (error instanceof Error) return redactLogOutput(error.message);
  return redactLogOutput(String(error));
}

async function createHistoryEntry(data: backupHistoryEntry) {
  try {
    await prisma.backupHistory.create({ data });
  } catch (error) {
    logger.error(`Failed to write backup history: ${getFailureDetails(error)}`);
  }
}

export async function createBackup(
  id: number,
  name: string,
  repository: string,
  keepLast: number
): Promise<backupHistoryEntry> {
  const backupJobData: backupHistoryEntry = {
    backupJobId: id,
    success: false,
  };
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const timeoutSetting = Number.parseInt(GIT_TIMEOUT || "15000", 10);
  const gitTimeoutMs =
    Number.isFinite(timeoutSetting) && timeoutSetting >= 0
      ? timeoutSetting
      : 15000;
  const options = {
    env: {
      ...process.env,
      GIT_ASKPASS: "/bin/false",
    },
  };
  let stage = "configuration";
  let folderName = `./backups/${id}_${sanitize(name)}`;

  try {
    const defaultLocation = await prisma.appConfig.findUnique({
      where: {
        key: "default_location",
      },
    });

    if (defaultLocation?.value === "smb_share") {
      folderName = `./tmp/backups/${id}-${sanitize(name)}`;
    }

    stage = "git clone";
    await runCommand(
      "git",
      ["clone", "--mirror", repository, `${folderName}/${currentTimestamp}`],
      options,
      gitTimeoutMs
    );

    if (defaultLocation?.value === "smb_share") {
      stage = "SMB upload";
      const config = await ConfigService.getStorageConfig();
      await runCommand(
        "smbclient",
        [
          `//${config.smbAddress}`,
          "-U",
          config.smbUsername,
          "--password",
          config.smbPassword,
          "-c",
          `prompt OFF; recurse ON; mkdir ${
            config.smbLocation
          }/${id}-${sanitize(name)}/${currentTimestamp}; cd ${
            config.smbLocation
          }/${id}-${sanitize(name)}/${currentTimestamp}; lcd ${folderName}/${currentTimestamp}; mput *`,
        ],
        options
      );
      stage = "temporary backup cleanup";
      fs.rmSync(`${folderName}/${currentTimestamp}`, {
        recursive: true,
        force: true,
      });
    } else {
      stage = "backup retention cleanup";
      const files = await fs.promises.readdir(`${folderName}/`);
      if (files.length >= keepLast) {
        const oldFiles = files.filter(
          (file) => Number.parseInt(file, 10) !== currentTimestamp
        );
        oldFiles.sort(
          (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10)
        );
        const filesToRemove = oldFiles.slice(
          0,
          oldFiles.length - keepLast + 1
        );
        for (const oldFile of filesToRemove) {
          await fs.promises.rm(`${folderName}/${oldFile}`, {
            recursive: true,
            force: true,
          });
        }
      }
    }

    backupJobData.success = true;
  } catch (error) {
    const commandError =
      error instanceof BackupCommandError ? error : undefined;
    if (stage === "git clone" && commandError?.timedOut) {
      backupJobData.message = `Git clone timed out after ${gitTimeoutMs} ms`;
    } else if (stage === "git clone") {
      backupJobData.message = "Missing privileges or cannot access";
    } else if (stage === "SMB upload") {
      backupJobData.message = "SMB upload failed";
    } else {
      backupJobData.message = `Backup failed during ${stage}`;
    }

    const details = getFailureDetails(error);
    logger.error(
      `Backup for ${name} failed during ${stage}${
        details ? `: ${details}` : ""
      }`
    );
  }

  await createHistoryEntry(backupJobData);
  return backupJobData;
}

export function scheduleCronJobs() {
  for (const cronJob of cronJobs) {
    cronJob.job.stop();
  }
  cronJobs = [];

  prisma.backupJob
    .findMany()
    .then((backupJobs) => {
      logger.info(
        `Scheduling ${backupJobs.length} backup job${
          backupJobs.length === 0 || backupJobs.length > 1 ? "s" : ""
        }`
      );
      for (const job of backupJobs) {
        if (job.accessTokenId) {
          prisma.accessToken
            .findUnique({
              where: {
                id: job.accessTokenId,
              },
              select: {
                token: true,
              },
            })
            .then((accessToken) => {
              if (!accessToken) {
                logger.error("Access token not found");
              } else {
                const decryptedToken = EncryptionService.decrypt(
                  accessToken.token
                );
                const repoWithToken = job.repository.replace(
                  "https://",
                  `https://${decryptedToken}@`
                );
                pushCronJob(
                  job.cron,
                  job.id,
                  job.name,
                  repoWithToken,
                  job.keepLast,
                  job.paused
                );
              }
            })
            .catch((error) => {
              logger.error(error);
            });
        } else {
          pushCronJob(
            job.cron,
            job.id,
            job.name,
            job.repository,
            job.keepLast,
            job.paused
          );
        }
      }
    })
    .catch((error) => {
      logger.error(error);
    });

  function pushCronJob(
    cronString: string,
    id: number,
    name: string,
    repository: string,
    keepLast: number,
    paused: boolean
  ) {
    const c = cron.schedule(cronString, async () => {
      logger.info(`Starting backup for ${name}`);
      const result = await createBackup(id, name, repository, keepLast);
      if (result.success) logger.info(`Backup for ${name} completed`);
    });
    cronJobs.push({ id: id, job: c });
    if (paused) {
      c.stop();
    }
  }
}

export function stopCronJob(id: number, deleteJob = false) {
  const job = cronJobs.find((j) => j.id === id);
  if (job) {
    job.job.stop();
    if (deleteJob) cronJobs = cronJobs.filter((j) => j.id !== id);
  }
}

export function resumeCronJob(id: number) {
  const job = cronJobs.find((j) => j.id === id);
  if (job) {
    job.job.start();
  }
}

async function main() {
  await prepareDatabase();
  app.use(
    "/dashboard",
    (req, res, next) => authenticateJWT(req, res, next, false),
    express.static("dist/dashboard")
  );
  app.use(
    "/login",
    (req, res, next) => authenticateJWT(req, res, next, true),
    express.static("dist/login")
  );
  app.use("/setup", userExistCheck, express.static("dist/setup"));
  app.use(express.static("dist"));

  scheduleCronJobs();
  app.listen(PORT, () => {
    logger.info(`Server running on port ${PORT}`);
  });
}

main().catch((error) => {
  logger.error("An error occurred while starting the server:" + error);
  process.exit(1);
});
