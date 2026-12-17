import gql from "graphql-tag";

export const commonEinvoiceTypes = gql`
  type EinvoiceDocument {
    id: ID!
    orderId: ID!
    fulfillmentId: ID
    refundId: ID
    documentNumber: String!
    type: String!
    format: String!
    profile: String!
    noticeCode: String
    deliveryStatus: String
    deliveryTransmissionId: String
    deliveryError: String
    hasPdf: Boolean!
    createdAt: DateTime!
  }
`;

export const adminApiExtensions = gql`
  ${commonEinvoiceTypes}

  type EinvoiceRefusal {
    id: ID!
    orderId: ID!
    fulfillmentId: ID
    refundId: ID
    code: String!
    reason: String!
    createdAt: DateTime!
  }

  type EinvoiceRetryResult {
    success: Boolean!
    documentNumber: String
    errorCode: String
    message: String
  }

  type EinvoiceDryRunResult {
    schemaVersion: Int!
    reportJson: String!
    orders: Int!
    fulfillments: Int!
    wouldIssue: Int!
    wouldIssueWithNotice: Int!
    wouldRefuse: Int!
    alreadyInvoiced: Int!
  }

  extend type Query {
    einvoiceDocuments(orderId: ID!): [EinvoiceDocument!]!
    einvoiceRefusals(orderId: ID!): [EinvoiceRefusal!]!
  }

  extend type Mutation {
    retryEinvoiceFulfillment(fulfillmentId: ID!): EinvoiceRetryResult!
    retryEinvoiceRefund(refundId: ID!): EinvoiceRetryResult!
    runEinvoiceDryRun(fromDate: DateTime, toDate: DateTime): EinvoiceDryRunResult!
  }
`;

export const shopApiExtensions = gql`
  ${commonEinvoiceTypes}

  extend type Query {
    orderEinvoiceDocuments(orderCode: String!): [EinvoiceDocument!]!
  }
`;
