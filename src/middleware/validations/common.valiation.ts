import { z } from "zod";
import * as fs from 'fs';
import * as path from 'path';

const formatFieldName = (fieldName: string) => {
    return fieldName
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
};

export const emailRequired = (email: string) => {
    const formattedFieldName = formatFieldName(email);

    return {
        [email]: z.union([
            z.string({
                message: `${formattedFieldName} is required`,
            }).email(`${formattedFieldName} must be a valid email address`)
              .min(1, `${formattedFieldName} cannot be empty`),
            z.number({
                message: `${formattedFieldName} is required`,
            })
        ]).optional()
    };
};

export const emailNotRequired = (email: string) => {
    const formattedFieldName = formatFieldName(email);

    return {
        [email]: z.string({
            message: `${formattedFieldName} must be a string`,
        }).email(`${formattedFieldName} must be a valid email address`)
          .optional()
          .or(z.literal('')),
    };
};

export const EmailValidation = (fieldName: string, required: boolean = true) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseValidation = z.string({
        message: `${formattedFieldName} is required`,
    }).email(`${formattedFieldName} must be a valid email address`);

    if (required) {
        return {
            [fieldName]: baseValidation.min(1, `${formattedFieldName} cannot be empty`),
        };
    } else {
        return {
            [fieldName]: baseValidation.optional().or(z.literal('')),
        };
    }
};

export const passwordRequired = (password: string) => {
    const formattedFieldName = formatFieldName(password);

    return {
        [password]: z.string({
            message: `${formattedFieldName} is required`,
        })
        .min(8, `${formattedFieldName} must be at least 8 characters`)
        .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-={}\[\]:;"'<>,.?/]).+$/, `${formattedFieldName} must include at least one uppercase letter, one lowercase letter, one number, and one special character`),
    };
};

export const NameValidation = (fieldName: string, required: boolean = true, min: number = 2, max: number = 50) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseValidation = z.string({
        message: `${formattedFieldName} is required`,
    })
    .regex(/^[a-zA-Z ]*$/, `${formattedFieldName} cannot contain numbers or special characters`)
    .min(min, `${formattedFieldName} must be at least ${min} characters`)
    .max(max, `${formattedFieldName} must be less than or equal to ${max} characters`);

    if (required) {
        return {
            [fieldName]: baseValidation,
        };
    } else {
        return {
            [fieldName]: baseValidation.optional().or(z.literal('')),
        };
    }
};

export const StringValidation = (fieldName: string, required: boolean = true, min: number = 1, max: number = 200) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseValidation = z.string({
        message: `${formattedFieldName} is required`,
    })
    .min(min, `${formattedFieldName} must be at least ${min} characters`)
    .max(max, `${formattedFieldName} must be less than or equal to ${max} characters`);

    if (required) {
        return {
            [fieldName]: baseValidation,
        };
    } else {
        return {
            [fieldName]: baseValidation.optional().or(z.literal('')),
        };
    }
};

export const arrayValidation = (fieldName: string, required: boolean = true) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseArrayValidation = z.array(z.any()).max(200).min(1, `${formattedFieldName} cannot be empty`);
    const baseStringValidation = z.string().max(200).min(1, `${formattedFieldName} cannot be empty`);

    const combinedValidation = z.union([baseArrayValidation, baseStringValidation]);

    if (required) {
        return {
            [fieldName]: combinedValidation,
        };
    } else {
        return {
            [fieldName]: z.union([
                z.array(z.any()).max(200),
                z.string().max(200)
            ]).optional().nullable(),
        };
    }
};

export const NumberValidation = (fieldName: string, required: boolean = true, min: number = 0) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseValidation = z.coerce.number({
        message: `${formattedFieldName} is required`,
    })
    .min(min, `${formattedFieldName} must be greater than or equal to ${min}`);

    if (required) {
        return {
            [fieldName]: baseValidation,
        };
    } else {
        return {
            [fieldName]: baseValidation.optional().nullable(),
        };
    }
};

export const fileValidation = (fieldName: string, required: boolean = true, files: any = {}, filetype: string = 'image', size: number = 25) => {
    const formattedFieldName = formatFieldName(fieldName);
    
    return {
        [fieldName]: z.any().superRefine((val, ctx) => {
            const fileArray = files && files[fieldName];
            
            if (required && (!fileArray || fileArray.length === 0)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `${formattedFieldName} is required`,
                });
                return;
            }

            if (fileArray !== undefined && fileArray.length > 0) {
                const MAX_SIZE = size * 1024 * 1024;
                let allowedTypes: string[] = [];
                if (filetype === 'image') {
                    allowedTypes = ['image/jpeg', 'image/png', 'image/gif'];
                } else {
                    allowedTypes = ['video/mp4', 'video/webm', 'video/avi'];
                }

                fileArray.forEach((uploadedFile: any) => {
                    if (!allowedTypes.includes(uploadedFile.mimetype)) {
                        ctx.addIssue({
                            code: z.ZodIssueCode.custom,
                            message: `${fieldName}: Invalid file type. Only ${filetype === 'image' ? 'images' : 'videos'} are allowed.`,
                        });
                    }
                    if (uploadedFile.size > MAX_SIZE) {
                        ctx.addIssue({
                            code: z.ZodIssueCode.custom,
                            message: `${fieldName}: File size exceeds the ${size}MB limit.`,
                        });
                    }
                });
            }
        })
    };
};

export const mobileValidation = (fieldName: string, required: boolean = true) => {
    const formattedFieldName = formatFieldName(fieldName);

    const baseValidation = z.string({
        message: `${formattedFieldName} is required`,
    })
    .superRefine((value, ctx) => {
        if (value.startsWith('+91')) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `${formattedFieldName} must be a valid 10-digit mobile number without country code (+91)`,
            });
            return;
        }

        if (!/^[789]\d{9}$/.test(value)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `${formattedFieldName} must be a valid mobile number`,
            });
        }
    });

    if (required) {
        return {
            [fieldName]: baseValidation.min(1, `${formattedFieldName} cannot be empty`),
        };
    } else {
        return {
            [fieldName]: baseValidation.optional().or(z.literal('')),
        };
    }
};

export const removeFiles = (files: any) => {
    try {
        if (files) {
                        Object.keys(files).forEach(fieldName => {
                if (Array.isArray(files[fieldName])) {
                    files[fieldName].forEach((value: any) => {
                        const uploadedFile = value.path;
                        const oldLogoPath = path.join(__dirname, '../../../', uploadedFile);
                                                if (fs.existsSync(oldLogoPath)) {
                            fs.unlinkSync(oldLogoPath);
                        }
                    });
                }
            });
        }
    } catch (error) {
            }
};

export const StringValidationConditional = (fieldName: string, whenField: string, whenValue: any, min: number = 1, max: number = 200) => {
    const formattedFieldName = formatFieldName(fieldName);

    return {
        [fieldName]: z.string()
            .min(min, `${formattedFieldName} must be at least ${min} characters`)
            .max(max, `${formattedFieldName} must be less than or equal to ${max} characters`)
            .optional()
            .or(z.literal(''))
            .nullable(),
    };
};