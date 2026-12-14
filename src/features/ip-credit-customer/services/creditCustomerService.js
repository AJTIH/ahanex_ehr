import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as creditCustomerRepository from "@/features/ip-credit-customer/repositories/creditCustomerRepository";
import { createCreditCustomerSchema, updateCreditCustomerSchema } from "@/features/ip-credit-customer/validations/credit-customer-validation";

// The one owner of the credit customer master. A customer is switched off, never deleted: discharge bills point at it.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_credit_customers", ...entry }, conn);
}

const duplicate = (error) => {
  if (isDuplicateEntryError(error)) throw errors.conflict("A credit customer with this code or name already exists.");
  throw error;
};

async function owned(actor, id, conn) {
  const customer = await creditCustomerRepository.getCreditCustomer(Number(id), conn);
  if (!customer || customer.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Credit customer not found.");
  return customer;
}

export const creditCustomerService = {
  async list(actor) {
    await requirePermission(actor, "IP.CREDITCUST.VIEW");
    return {
      customers: await creditCustomerRepository.listCreditCustomers(actor.activeCampusId),
      canAdd: hasPermission(actor, "IP.CREDITCUST.ADD"),
      canEdit: hasPermission(actor, "IP.CREDITCUST.EDIT"),
    };
  },

  async get(actor, id) {
    await requirePermission(actor, "IP.CREDITCUST.VIEW");
    return owned(actor, id);
  },

  async setActive(actor, id, isActive) {
    await requirePermission(actor, "IP.CREDITCUST.EDIT");
    const active = isActive === true;
    return withTransaction(async (conn) => {
      const customer = await owned(actor, id, conn);
      await creditCustomerRepository.setCreditCustomerActive(customer.id, { isActive: active, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_CREDIT_CUSTOMER_UPDATED", entityId: customer.id, summary: `Credit customer ${customer.code} ${active ? "activated" : "deactivated"}`, oldValues: { isActive: customer.isActive }, newValues: { isActive: active } });
      return { id: customer.id };
    });
  },

  async create(actor, input) {
    await requirePermission(actor, "IP.CREDITCUST.ADD");
    const data = createCreditCustomerSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const id = await creditCustomerRepository.insertCreditCustomer({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "IP_CREDIT_CUSTOMER_CREATED", entityId: id, summary: `Credit customer ${data.code} created`, newValues: data });
        return { id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "IP.CREDITCUST.EDIT");
    const data = updateCreditCustomerSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const customer = await owned(actor, id, conn);
        await creditCustomerRepository.updateCreditCustomer(customer.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "IP_CREDIT_CUSTOMER_UPDATED", entityId: customer.id, summary: `Credit customer ${customer.code} updated`, oldValues: customer, newValues: data });
        return { id: customer.id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },
};
